import { Request, Response, NextFunction } from 'express';
import prisma from '../config/db';
import {
  APP_AUDIENCE,
  ADMIN_AUDIENCE,
  verifyToken,
  isAdminSessionRevoked,
  type AppTokenClaims,
} from '../services/tokenService';

export interface AuthRequest extends Request {
  user?: any;
  tokenClaims?: AppTokenClaims & { exp?: number };
}

const bearer = (req: Request): string | null => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
};

const loadActiveUser = async (userId: number) =>
  prisma.user.findUnique({ where: { id: userId } });

/**
 * Mobile-app authentication.
 *
 * Accepts only app-audience tokens. `ALLOW_LEGACY_NO_AUDIENCE_TOKENS=true` (default
 * off) also accepts the pre-audience tokens already installed on users' phones
 * so this change doesn't sign everyone out on deploy; turn it off once those
 * have aged past their 30-day expiry. Note the legacy allowance applies ONLY
 * here — an admin session must always be minted explicitly as one, so there's
 * no window in which a legacy token confers admin access.
 */
export const authenticate = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const token = bearer(req);

  if (!token) {
    res.status(401).json({ error: 'Unauthorized, no token' });
    return;
  }

  try {
    const allowLegacy = process.env.ALLOW_LEGACY_NO_AUDIENCE_TOKENS === 'true';
    const claims = verifyToken(token, APP_AUDIENCE, allowLegacy);
    const user = await loadActiveUser(claims.id);

    if (!user) {
      res.status(401).json({ error: 'Unauthorized, user not found' });
      return;
    }

    if (user.banned) {
      res.status(403).json({ error: 'Account has been banned due to policy violations.' });
      return;
    }

    req.user = user;
    req.tokenClaims = claims;
    next();
  } catch (error) {
    res.status(401).json({ error: 'Unauthorized, token failed' });
  }
};

/**
 * Admin-panel authentication.
 *
 * Requires an admin-audience token (short-lived, revocable), re-reads the
 * user's role from the database on every request so a demotion takes effect
 * immediately, and checks the revocation list. No legacy-token allowance.
 */
export const authenticateAdmin = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  const token = bearer(req);

  if (!token) {
    res.status(401).json({ error: 'Unauthorized, no token' });
    return;
  }

  let claims: AppTokenClaims & { exp?: number };
  try {
    claims = verifyToken(token, ADMIN_AUDIENCE) as AppTokenClaims & { exp?: number };
  } catch {
    res.status(401).json({ error: 'Admin session expired or invalid. Please sign in again.' });
    return;
  }

  try {
    if (await isAdminSessionRevoked(claims)) {
      res.status(401).json({ error: 'This admin session has been revoked. Please sign in again.' });
      return;
    }
  } catch (error: any) {
    // Fails closed — see isAdminSessionRevoked.
    res.status(error?.statusCode ?? 503).json({ error: 'Session verification unavailable. Please retry.' });
    return;
  }

  const user = await loadActiveUser(claims.id);
  if (!user) {
    res.status(401).json({ error: 'Unauthorized, user not found' });
    return;
  }
  if (user.banned) {
    res.status(403).json({ error: 'Account has been banned.' });
    return;
  }

  req.user = user;
  req.tokenClaims = claims;
  next();
};

export const authorizeAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  const adminRoles = ['SUPER_ADMIN', 'FINANCE_ADMIN', 'FRAUD_ANALYST'];
  if (req.user && adminRoles.includes(req.user.role)) {
    next();
  } else {
    res.status(403).json({ error: 'Forbidden, admin only' });
  }
};

export const authorizeSuperAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (req.user?.role === 'SUPER_ADMIN') {
    next();
  } else {
    res.status(403).json({ error: 'Forbidden, super admin only' });
  }
};

const authorizeRoles = (roles: string[], label: string) => (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): void => {
  if (req.user && roles.includes(req.user.role)) {
    next();
    return;
  }
  res.status(403).json({ error: `Forbidden, ${label} only` });
};

export const authorizeFinanceAdmin = authorizeRoles(['SUPER_ADMIN', 'FINANCE_ADMIN'], 'finance admin');
export const authorizeFraudAnalyst = authorizeRoles(['SUPER_ADMIN', 'FRAUD_ANALYST'], 'fraud analyst');
