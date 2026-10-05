import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import requestIp from 'request-ip';
import crypto from 'crypto';
import { getRequiredSecret } from '../config/secrets';

/**
 * Cheap, DB-free identification of the caller, run before rate limiting.
 *
 * Two reasons this exists:
 *
 * 1. Rate limiting by IP is wrong on mobile. Carrier-grade NAT puts
 *    thousands of subscribers behind a single address — near-universal on
 *    Indian mobile data, which is this app's market. A 1000-req/15min IP
 *    budget is roughly 80 user sessions, shared across a whole carrier pool,
 *    so legitimate users would 429 each other off the service at launch
 *    scale. Keying on the authenticated user instead gives each account its
 *    own budget and leaves the IP fallback only for unauthenticated calls.
 *
 * 2. The JWT was being verified twice per request (once here-ish in
 *    fraudMiddleware, once in authMiddleware). Decoding once and reusing it
 *    removes a signature verification from every request.
 *
 * Deliberately does NOT touch the database and does NOT authorize anything:
 * `authenticate` remains the only thing that loads the user, checks bans and
 * decides access. A forged token gets no further than a rate-limit bucket.
 */

export interface IdentifiedRequest extends Request {
  authUserId?: number;
  clientIp?: string;
  clientIpHash?: string;
}

export const hashIp = (ip: string) => crypto.createHash('sha256').update(ip).digest('hex');

export const identifyRequester = (req: Request, _res: Response, next: NextFunction) => {
  const r = req as IdentifiedRequest;
  const ip = requestIp.getClientIp(req) || 'unknown';
  r.clientIp = ip;
  r.clientIpHash = hashIp(ip);

  const token = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice(7).trim()
    : null;

  if (token) {
    try {
      // No audience constraint: this is only used to pick a rate-limit
      // bucket, and both app and admin tokens deserve their own bucket.
      const decoded = jwt.verify(token, getRequiredSecret('JWT_SECRET')) as { id?: number };
      if (typeof decoded.id === 'number') r.authUserId = decoded.id;
    } catch {
      // Invalid/expired token — fall through to IP-keyed limiting. The
      // authoritative 401 comes from authenticate on protected routes.
    }
  }

  next();
};

/**
 * Rate-limit bucket for a request: the account when we know it, otherwise the
 * hashed IP. Shared by every limiter so they all bucket consistently.
 */
export const rateLimitKey = (req: Request): string => {
  const r = req as IdentifiedRequest;
  if (r.authUserId) return `u:${r.authUserId}`;
  return `ip:${r.clientIpHash ?? hashIp(requestIp.getClientIp(req) || 'unknown')}`;
};
