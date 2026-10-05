import rateLimit from 'express-rate-limit';
import { RedisRateLimitStore } from './redisRateLimitStore';
import { rateLimitKey } from './identifyMiddleware';

/**
 * All limiters bucket by authenticated user when one is known, falling back
 * to the hashed IP only for anonymous traffic (see identifyMiddleware).
 *
 * Keying purely on IP — what these did before — is actively harmful on
 * mobile: carrier-grade NAT means thousands of subscribers share one address,
 * so an IP budget is really a shared carrier budget and legitimate users
 * rate-limit each other off the service. That is a launch-scale outage, not a
 * fraud control.
 */
export const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000, // per account (or per anonymous IP)
  message: 'Too many requests, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: rateLimitKey,
  store: new RedisRateLimitStore('global'),
});

/**
 * Login is the one place IP keying is still right: there is no authenticated
 * user yet, and the whole point is to slow down credential stuffing from a
 * single source. Raised from 20 because 20/hour is easily reached by a shared
 * NAT address with ordinary users signing in.
 */
export const authLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: Number(process.env.AUTH_RATE_LIMIT_PER_HOUR || 100),
  message: 'Too many login attempts, please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
  store: new RedisRateLimitStore('auth'),
});

/**
 * Per account, not per IP — this one genuinely must be per account, or a
 * single NAT'd IP would cap an entire carrier's users at 5 withdrawals a day
 * between them.
 */
export const withdrawalLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000, // 1 day
  max: 5,
  message: 'Daily withdrawal request limit reached',
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: rateLimitKey,
  store: new RedisRateLimitStore('withdrawal'),
});
