import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { getRequiredSecret } from '../config/secrets';
import { redisConnection } from './queueService';
import logger from '../utils/logger';

/**
 * Token audiences.
 *
 * Previously there was exactly one kind of token: a 30-day `{ id }` JWT
 * issued by POST /api/auth/google and accepted everywhere. The admin panel
 * logged in through that same endpoint and got that same token, so a token
 * lifted off a phone was a full admin credential for any account that
 * happened to hold an admin role, valid for a month, with no way to revoke
 * it short of rotating JWT_SECRET for every user at once.
 *
 * Admin sessions are now a separate audience with their own short lifetime
 * and their own revocation path. A mobile token is rejected by admin routes
 * and an admin token is rejected by app routes, regardless of the role on
 * the underlying user record.
 */
export const APP_AUDIENCE = 'reelflow-app';
export const ADMIN_AUDIENCE = 'reelflow-admin';

export const APP_TOKEN_TTL = '30d';
// Admin sessions are deliberately short. Re-authenticating is a single click
// through Google, so there's no reason to hold a privileged credential for
// longer than a working day.
export const ADMIN_TOKEN_TTL_SECONDS = 8 * 60 * 60;

export interface AppTokenClaims {
  id: number;
  aud: string;
  jti?: string;
  iat: number;
}

const revokedJtiKey = (jti: string) => `revoked_jti:${jti}`;
const sessionEpochKey = (userId: number) => `admin_session_epoch:${userId}`;

export const signAppToken = (userId: number): string =>
  jwt.sign({ id: userId }, getRequiredSecret('JWT_SECRET'), {
    expiresIn: APP_TOKEN_TTL,
    audience: APP_AUDIENCE,
  });

export const signAdminToken = (userId: number): { token: string; expiresIn: number } => {
  const token = jwt.sign(
    { id: userId, jti: crypto.randomUUID() },
    getRequiredSecret('JWT_SECRET'),
    { expiresIn: ADMIN_TOKEN_TTL_SECONDS, audience: ADMIN_AUDIENCE },
  );
  return { token, expiresIn: ADMIN_TOKEN_TTL_SECONDS };
};

/**
 * Verifies a token against an expected audience.
 *
 * `allowLegacyNoAudience` exists for the rollout: tokens minted before
 * audiences were introduced carry no `aud` claim at all, and rejecting them
 * outright would sign out every installed app on deploy. Only the app
 * audience accepts them — an admin session must always be explicitly minted
 * as one, so there is no window where a legacy token grants admin access.
 */
export const verifyToken = (
  token: string,
  expectedAudience: string,
  allowLegacyNoAudience = false,
): AppTokenClaims => {
  const secret = getRequiredSecret('JWT_SECRET');
  try {
    return jwt.verify(token, secret, { audience: expectedAudience }) as unknown as AppTokenClaims;
  } catch (error: any) {
    // The legacy allowance is structurally limited to the app audience, not
    // merely by convention at the call sites. An audience-less token is by
    // definition one minted before admin sessions existed as a separate
    // thing, so honouring one as an admin credential would recreate exactly
    // the privilege escalation this module exists to close — even if some
    // future caller passes `true` here by mistake.
    if (!allowLegacyNoAudience || expectedAudience !== APP_AUDIENCE) throw error;

    // Retry without the audience constraint, but only accept the result if
    // the token genuinely has no audience — a token minted for a *different*
    // audience must still be rejected.
    const decoded = jwt.verify(token, secret) as unknown as AppTokenClaims;
    if (decoded.aud !== undefined) throw error;
    return decoded;
  }
};

/** Marks a single admin session as revoked for the remainder of its lifetime. */
export const revokeAdminJti = async (jti: string, expSeconds: number): Promise<void> => {
  const ttl = Math.max(1, expSeconds - Math.floor(Date.now() / 1000));
  await redisConnection.set(revokedJtiKey(jti), '1', 'EX', ttl);
};

/**
 * Invalidates every admin session issued to a user before now — the "log this
 * admin out everywhere" / "they've been compromised" action.
 */
export const revokeAllAdminSessions = async (userId: number): Promise<void> => {
  await redisConnection.set(
    sessionEpochKey(userId),
    String(Math.floor(Date.now() / 1000)),
    'EX',
    ADMIN_TOKEN_TTL_SECONDS,
  );
};

/**
 * True when this specific admin token has been revoked.
 *
 * Fails CLOSED: if Redis can't be reached we cannot prove a token wasn't
 * revoked, and the blast radius of honouring a revoked *admin* credential is
 * far worse than an operator seeing a sign-in error. This is the opposite
 * call from fraudMiddleware, which fails open — the difference is that this
 * path is privileged and low-volume.
 */
export const isAdminSessionRevoked = async (claims: AppTokenClaims): Promise<boolean> => {
  try {
    if (claims.jti) {
      const revoked = await redisConnection.get(revokedJtiKey(claims.jti));
      if (revoked) return true;
    }
    const epoch = await redisConnection.get(sessionEpochKey(claims.id));
    if (epoch && claims.iat < Number(epoch)) return true;
    return false;
  } catch (error: any) {
    logger.error('Admin session revocation check failed, refusing the request', {
      userId: claims.id,
      error: error?.message,
    });
    throw Object.assign(new Error('Session verification unavailable'), { statusCode: 503 });
  }
};
