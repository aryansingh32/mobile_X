import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import prisma from '../config/db';
import { getBalance } from '../services/ledgerService';
import admin from '../config/firebase';
import { OAuth2Client } from 'google-auth-library';
import { v4 as uuidv4 } from 'uuid';
import { updateStreak } from '../services/expService';
import { signAppToken, signAdminToken, revokeAdminJti } from '../services/tokenService';

const googleClient = new OAuth2Client();

// Kept in sync with authMiddleware's authorizeAdmin.
const ADMIN_ROLES = ['SUPER_ADMIN', 'FINANCE_ADMIN', 'FRAUD_ANALYST'];

function generateReferralCode(): string {
  return 'RF' + uuidv4().replace(/-/g, '').substring(0, 8).toUpperCase();
}

/**
 * Verifies a Google/Firebase ID token and returns the confirmed identity.
 * Shared by the app login and the admin login so the two can never drift
 * apart on how rigorously a token is checked.
 */
interface VerifiedIdentity {
  email: string;
  googleId: string;
  name: string | undefined;
}

const verifyGoogleIdToken = async (idToken: string): Promise<VerifiedIdentity> => {
  const fail = (status: number, message: string) =>
    Object.assign(new Error(message), { statusCode: status });

  let email: string | undefined;
  let googleId = '';
  let name: string | undefined;
  let emailVerified = false;

  try {
    const decodedToken = await admin.auth().verifyIdToken(idToken);
    email = decodedToken.email;
    googleId = decodedToken.uid;
    name = decodedToken.name;
    emailVerified = decodedToken.email_verified === true;
  } catch {
    const clientId = process.env.GOOGLE_CLIENT_ID;
    if (!clientId) {
      // google-auth-library skips the audience check when `audience` is
      // falsy, which would accept a token minted for any Google OAuth
      // client. Refuse rather than verify with the check disabled.
      console.error('GOOGLE_CLIENT_ID is not configured — refusing to verify without an audience check');
      throw fail(500, 'Authentication is not configured correctly.');
    }
    const ticket = await googleClient.verifyIdToken({ idToken, audience: clientId });
    const payload = ticket.getPayload();
    if (!payload) throw fail(401, 'Invalid token payload');
    email = payload.email;
    googleId = payload.sub || '';
    name = payload.name;
    emailVerified = payload.email_verified === true;
  }

  if (!email) throw fail(400, 'Email not available from Google account');
  // Accounts are keyed on email, so an unverified one is an account-takeover
  // primitive: anyone able to mint a token asserting a victim's address would
  // otherwise be handed that victim's account.
  if (!emailVerified) throw fail(403, 'Please verify your email address with your provider before signing in.');
  if (!googleId) throw fail(401, 'Invalid token: missing subject');

  return { email, googleId, name };
};

/**
 * POST /api/auth/admin/google — admin panel sign-in.
 *
 * Separate from the mobile login on purpose. It mints a short-lived token in
 * the admin audience which app routes reject, and which can be revoked; the
 * mobile token this used to hand out was a 30-day credential accepted
 * everywhere with no revocation path at all.
 */
export const adminGoogleLogin = async (req: Request, res: Response): Promise<void> => {
  try {
    const { idToken } = req.body;
    if (!idToken) {
      res.status(400).json({ error: 'ID token is required' });
      return;
    }

    const identity = await verifyGoogleIdToken(idToken);
    const user = await prisma.user.findUnique({ where: { email: identity.email } });

    // Deliberately the same response for "no such user" and "not an admin":
    // this endpoint shouldn't confirm which email addresses have accounts.
    if (!user || !ADMIN_ROLES.includes(user.role) || user.banned) {
      console.warn(`Admin login refused for ${identity.email}`);
      res.status(403).json({ error: 'This account does not have admin access.' });
      return;
    }
    if (user.googleId && user.googleId !== identity.googleId) {
      res.status(409).json({ error: 'This email is already linked to a different sign-in identity.' });
      return;
    }

    const { token, expiresIn } = signAdminToken(user.id);
    await prisma.auditLog.create({
      data: { adminId: user.id, action: 'ADMIN_LOGIN', details: `role=${user.role}` },
    }).catch(() => undefined);

    res.json({
      token,
      expiresIn,
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
    });
  } catch (error: any) {
    const status = error?.statusCode ?? 401;
    if (status >= 500) console.error('Admin auth error:', error?.message);
    res.status(status).json({ error: status >= 500 ? 'Authentication failed.' : error.message });
  }
};

/**
 * POST /api/auth/admin/logout — revokes the calling admin session.
 */
export const adminLogout = async (req: any, res: Response): Promise<void> => {
  try {
    const claims = req.tokenClaims;
    if (claims?.jti && claims?.exp) {
      await revokeAdminJti(claims.jti, claims.exp);
    }
    res.json({ message: 'Signed out' });
  } catch (error: any) {
    console.error('Admin logout error:', error?.message);
    res.json({ message: 'Signed out' });
  }
};

export const googleLogin = async (req: Request, res: Response): Promise<void> => {
  try {
    const { idToken } = req.body;
    if (!idToken) {
      res.status(400).json({ error: 'ID token is required' });
      return;
    }

    // Same verifier the admin login uses, so the two can't drift apart.
    let identity: VerifiedIdentity;
    try {
      identity = await verifyGoogleIdToken(idToken);
    } catch (verifyError: any) {
      const status = verifyError?.statusCode ?? 401;
      if (status >= 500) console.error('Google Auth Error:', verifyError?.message);
      res.status(status).json({ error: status >= 500 ? 'Authentication failed.' : (verifyError?.statusCode ? verifyError.message : 'Invalid token. Please sign in again.') });
      return;
    }
    const { email, googleId, name } = identity;

    let user = await prisma.user.findUnique({ where: { email } });

    if (!user) {
      try {
        user = await prisma.user.create({
          data: {
            googleId,
            email,
            name: (name || 'User').slice(0, 100),
            referralCode: generateReferralCode(),
          }
        });
      } catch (createError: any) {
        // A double-tapped first sign-in races two creates for the same email;
        // the loser used to surface as "Invalid token". Use the winner's row.
        if (createError?.code !== 'P2002') throw createError;
        user = await prisma.user.findUniqueOrThrow({ where: { email } });
      }
    }
    if (user.googleId && user.googleId !== googleId) {
      // Same verified email, different identity subject — never hand out a
      // token for the existing account.
      console.warn(`Rejected login: googleId mismatch for user ${user.id}`);
      res.status(409).json({ error: 'This email is already linked to a different sign-in identity.' });
      return;
    } else if (!user.googleId) {
      // First federated sign-in for a pre-existing record — safe to bind now
      // that the email is confirmed verified.
      user = await prisma.user.update({
        where: { id: user.id },
        data: { googleId },
      });
    }

    // Login never checked this, so a banned account was issued a fresh
    // 30-day token and then hit 403 on every request after it.
    if (user.banned) {
      res.status(403).json({ error: 'This account has been banned due to policy violations.' });
      return;
    }

    const streakResult = await updateStreak(user.id);
    user = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });

    // App audience — rejected by admin routes even if this user holds an
    // admin role. Admins sign in separately via /api/auth/admin/google.
    const jwtToken = signAppToken(user.id);

    const balance = await getBalance(user.id);

    res.json({
      token: jwtToken,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        coins: balance,
        xp: user.xp,
        level: user.level,
        streak: user.streak,
        role: user.role,
        referralCode: user.referralCode
      },
      streakReset: streakResult.broken
    });
  } catch (error: any) {
    console.error('Google Auth Error:', error.message);
    res.status(401).json({ error: 'Invalid token. Please sign in again.' });
  }
};
