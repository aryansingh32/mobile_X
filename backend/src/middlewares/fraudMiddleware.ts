import { Request, Response, NextFunction } from 'express';
import requestIp from 'request-ip';
import { logFraud } from '../services/fraudService';
import prisma from '../config/db';
import { redisConnection } from '../services/queueService';
import logger from '../utils/logger';

import { hashIp } from './identifyMiddleware';

const REDIS_TIMEOUT_MS = 750;

/**
 * How many distinct accounts may share one IP before it's worth noting.
 *
 * Deliberately high and configurable. Mobile carriers NAT thousands of
 * subscribers behind a single address, so a low number here does not detect
 * fraud — it detects "user is on mobile data". Treat any value below ~20 as
 * a guarantee of mass false positives.
 */
// Per-identity requests per minute before a 429. Feed prefetch + ad events +
// telemetry make 150 easy to reach for a normal active user.
const MAX_REQUESTS_PER_MINUTE = Number(process.env.FRAUD_MAX_REQUESTS_PER_MINUTE || 300);

const MULTI_ACCOUNT_IP_THRESHOLD = Number(process.env.MULTI_ACCOUNT_IP_THRESHOLD || 25);

/**
 * Risk added the first time a user is seen on an over-subscribed IP each day.
 * Small on purpose: reaching the shadow-ban threshold should require either
 * a sustained pattern or corroboration from a stronger signal, never a single
 * day behind a shared router.
 */
const MULTI_ACCOUNT_IP_RISK_INCREMENT = Number(process.env.MULTI_ACCOUNT_IP_RISK_INCREMENT || 5);

/**
 * How many x-forwarded-for hops our own infrastructure contributes. Mirrors
 * the value handed to `app.set('trust proxy', …)` in index.ts — keep the two
 * in sync, or the proxy heuristic below will misjudge the hop count.
 */
const EXPECTED_PROXY_HOPS = Number(process.env.TRUST_PROXY_HOPS || 1);

/**
 * Races a Redis call against a timeout so this middleware — which runs on
 * EVERY request, before any route — can never hang the whole API if Redis
 * is slow or unreachable. `ioredis` is configured with an unbounded offline
 * queue (required for BullMQ), so an unguarded `await redisConnection.x()`
 * during an outage would hang indefinitely rather than reject, which
 * combined with `app.use(fraudDetectionMiddleware)` would mean a Redis blip
 * takes the entire API down. On timeout/error this returns `fallback`
 * instead of throwing — fraud tracking degrades, but real traffic isn't
 * blocked because of an infrastructure hiccup elsewhere.
 */
const withRedisTimeout = async <T>(op: Promise<T>, fallback: T): Promise<T> => {
  try {
    return await Promise.race([
      op,
      new Promise<T>((_, reject) => setTimeout(() => reject(new Error('redis_timeout')), REDIS_TIMEOUT_MS)),
    ]);
  } catch (error: any) {
    logger.warn('Fraud middleware: Redis call failed/timed out, failing open', { error: error?.message });
    return fallback;
  }
};

export const fraudDetectionMiddleware = async (req: any, res: Response, next: NextFunction) => {
  try {
    // identifyRequester (which runs earlier) has already resolved these
    // without a DB hit. Reusing them removes a second JWT signature
    // verification and a second IP hash from every request.
    const clientIp = req.clientIp ?? requestIp.getClientIp(req) ?? 'unknown';
    const ipHash = req.clientIpHash ?? hashIp(clientIp);
    const userId: number | undefined = req.user?.id ?? req.authUserId;

    // ── Multi-account-per-IP signal ────────────────────────────────────────
    //
    // This was, by some distance, the most damaging bug in the codebase.
    //
    // It fired at `usersOnIp > 3`, added +50 riskScore on EVERY request, and
    // shadow-banned at >80. So any user sharing an IP with three others was
    // shadow-banned on their *second request* — and shadow-banned users have
    // every subsequent reward written with a SHADOW_ prefix, which the
    // balance query excludes. They keep earning coins they can never withdraw,
    // with nothing in the UI telling them.
    //
    // A shared IP is close to meaningless on mobile. Indian carriers (this
    // app prices in ₹ and pays out over UPI) put thousands of subscribers
    // behind one CGNAT address; so does any office, campus or café WiFi. At
    // launch scale this would have silently shadow-banned the large majority
    // of legitimate users during their first session.
    //
    // It also cost 2–3 Postgres statements on every single API request.
    //
    // Now: the threshold is NAT-aware and configurable, the score is bumped
    // at most once per (user, IP, day) rather than per request, and an IP
    // collision on its own can no longer trigger an automatic shadow-ban —
    // it raises risk and files an incident for a human. Automatic banning is
    // left to the device-fingerprint farm detector, which is a far stronger
    // signal (see fingerprintController).
    if (userId) {
      const ipUsersKey = `ip_users:${ipHash}`;
      // Issued in one tick so ioredis pipelines them in order on the single
      // connection — one round trip's latency instead of three sequential ones.
      const [, , usersOnIp] = await withRedisTimeout(
        Promise.all([
          redisConnection.sadd(ipUsersKey, String(userId)),
          redisConnection.expire(ipUsersKey, 3600),
          redisConnection.scard(ipUsersKey),
        ]) as Promise<[unknown, unknown, number]>,
        [0, 0, 0] as [unknown, unknown, number],
      );

      if (usersOnIp > MULTI_ACCOUNT_IP_THRESHOLD) {
        // Only the first request from this user on this IP today does any
        // work. Without this guard the score climbed without bound and wrote
        // to Postgres on every request.
        const day = new Date().toISOString().slice(0, 10);
        const seenKey = `ip_risk_applied:${userId}:${ipHash}:${day}`;
        const isFirstToday = await withRedisTimeout(
          redisConnection.set(seenKey, '1', 'EX', 26 * 3600, 'NX'),
          null as string | null,
        );

        if (isFirstToday) {
          const userIds = await withRedisTimeout(redisConnection.smembers(ipUsersKey), [] as string[]);
          // MEDIUM, not HIGH: on mobile this is a weak signal on its own.
          await logFraud(userId, 'MULTI_ACCOUNT_IP', 'MEDIUM', {
            clientIp, usersOnIp, threshold: MULTI_ACCOUNT_IP_THRESHOLD, userIds: userIds.slice(0, 50),
          }).catch(() => undefined);

          await prisma.user.update({
            where: { id: userId },
            data: { riskScore: { increment: MULTI_ACCOUNT_IP_RISK_INCREMENT } },
          }).catch((error) => logger.warn('Failed to increment riskScore', { error: error?.message }));
        }
      }
    }

    const identityKey = userId ? `user:${userId}` : `ip:${ipHash}`;
    const rateKey = `ratelimit:${identityKey}`;

    // Basic Rate Limiting / Auto-tapper detection. Fallback of 1 on Redis
    // failure means "treat as first request this window" — fails open
    // rather than either blocking everyone or silently disabling the check.
    const count = await withRedisTimeout(redisConnection.incr(rateKey), 1);
    if (count === 1) {
      await withRedisTimeout(redisConnection.expire(rateKey, 60), 0);
    }

    if (count > MAX_REQUESTS_PER_MINUTE) {
      if (userId) {
        await logFraud(userId, 'HIGH_REQUEST_RATE', 'MEDIUM', { count, clientIp }).catch(() => undefined);
      }
      res.status(429).json({ error: 'Suspicious activity detected. Please slow down.' });
      return;
    }

    // ── Proxy/VPN heuristic ────────────────────────────────────────────────
    //
    // This used to be `xff.includes(',')`, which is true for literally every
    // request in any proxied deployment: Railway's own edge adds a hop, so
    // x-forwarded-for is always "client, edge". That meant a FraudIncident
    // INSERT on every authenticated request — roughly 120k rows per 10k-user
    // session wave — and a fraud log where every entry was noise, which is
    // worse than no signal at all because it buries the real ones.
    //
    // The number of hops our own infrastructure adds is already known: it's
    // TRUST_PROXY_HOPS (see index.ts). Anything beyond that came from in
    // front of us, which is what actually suggests a proxy or VPN. Deduped
    // per user per day so a genuine detection is recorded once, not per
    // request.
    if (userId) {
      const xff = req.headers['x-forwarded-for'];
      const hops = typeof xff === 'string' ? xff.split(',').filter((p: string) => p.trim()).length : 0;

      if (hops > EXPECTED_PROXY_HOPS + 1) {
        const day = new Date().toISOString().slice(0, 10);
        const proxyKey = `proxy_flag:${userId}:${day}`;
        const isFirstToday = await withRedisTimeout(
          redisConnection.set(proxyKey, '1', 'EX', 26 * 3600, 'NX'),
          null as string | null,
        );
        if (isFirstToday) {
          await logFraud(userId, 'PROXY_OR_VPN_DETECTED', 'LOW', {
            hops, expectedHops: EXPECTED_PROXY_HOPS, xff,
          }).catch(() => undefined);
        }
      }
    }

    next();
  } catch (error: any) {
    // Last-resort safety net: this middleware must never be the reason a
    // legitimate request fails. Log and let the request through — fraud
    // signals are best-effort, availability is not negotiable.
    logger.error('fraudDetectionMiddleware failed unexpectedly, failing open', { error: error?.message, stack: error?.stack });
    next();
  }
};
