import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { getRequiredSecret } from '../config/secrets';
import { redisConnection } from '../services/queueService';
import logger from '../utils/logger';

// How far in the past a request may be signed. Matches the nonce TTL below.
const MAX_REQUEST_AGE_MS = 5 * 60 * 1000;
// How far in the *future* a timestamp may be. Previously unbounded: the check
// was `now - timestamp > MAX_AGE`, which a timestamp of year-3000 passes
// trivially, permanently disabling expiry for that request. A minute of
// tolerance covers genuine client clock skew.
const MAX_CLOCK_SKEW_MS = 60 * 1000;
// Nonces live slightly past the timestamp window so a request can never be
// replayed after its own nonce has been forgotten.
const NONCE_TTL_SECONDS = 360;
const MAX_NONCE_LENGTH = 128;
const MAX_SIGNED_BODY_BYTES = 50_000;

const HEX_64 = /^[0-9a-f]{64}$/i;

// Counts requests still arriving with the pre-binding signature shape, so the
// rollout of ALLOW_LEGACY_SIGNATURE=false can be timed off real traffic
// rather than guessed. Reset on restart; sampled into the logs below.
let legacySignatureCount = 0;
const LEGACY_LOG_SAMPLE = 100;

export const getLegacySignatureCount = (): number => legacySignatureCount;

/**
 * Deterministic serialization of the query string. MUST stay byte-identical
 * to canonicalQuery() in the mobile client (reel-flow/src/api/client.ts) —
 * if you change one, change the other or every request 401s.
 *
 * Express has already URL-decoded req.query, and the client signs its raw
 * (also undecoded) param values, so neither side re-encodes.
 */
const canonicalQuery = (query: Record<string, any>): string => {
  const parts: string[] = [];
  for (const key of Object.keys(query).sort()) {
    const value = query[key];
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) parts.push(`${key}=${String(item)}`);
    } else {
      parts.push(`${key}=${String(value)}`);
    }
  }
  return parts.join('&');
};

const MAX_DEPTH = 5;
const sortObjectKeys = (obj: any, depth = 0): any => {
  if (depth > MAX_DEPTH) return obj; // Stop recursing — DoS guard on deep nesting
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(item => sortObjectKeys(item, depth + 1));
  return Object.keys(obj).sort().reduce((acc: any, key) => {
    acc[key] = sortObjectKeys(obj[key], depth + 1);
    return acc;
  }, {});
};

export const verifyApiSignature = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const signature = req.headers['x-api-signature'];
    const timestamp = req.headers['x-api-timestamp'];
    const nonce = req.headers['x-api-nonce'];

    if (typeof signature !== 'string' || typeof timestamp !== 'string' || typeof nonce !== 'string') {
      res.status(401).json({ error: 'Missing API signature, timestamp, or nonce' });
      return;
    }

    if (!HEX_64.test(signature)) {
      // Buffer.from(x, 'hex') silently truncates at the first non-hex byte, so
      // a malformed signature must be rejected up front rather than compared.
      res.status(401).json({ error: 'Malformed API signature' });
      return;
    }

    if (nonce.length === 0 || nonce.length > MAX_NONCE_LENGTH) {
      // Bounds the Redis key we're about to write on an unauthenticated path.
      res.status(401).json({ error: 'Invalid nonce' });
      return;
    }

    // Number() rather than parseInt(): parseInt('abc') is NaN, and the old
    // comparison `now - NaN > MAX_AGE` evaluates to false, so any non-numeric
    // timestamp skipped the expiry check entirely.
    const timestampMs = Number(timestamp);
    if (!Number.isFinite(timestampMs)) {
      res.status(401).json({ error: 'Invalid timestamp' });
      return;
    }

    const age = Date.now() - timestampMs;
    if (age > MAX_REQUEST_AGE_MS) {
      res.status(401).json({ error: 'Request timestamp expired' });
      return;
    }
    if (age < -MAX_CLOCK_SKEW_MS) {
      res.status(401).json({ error: 'Request timestamp is too far in the future' });
      return;
    }

    // If the request has no body or an empty body, config.data on the client
    // is undefined, so the client signs ''. We must match that.
    let bodyString = '';
    if (req.body && Object.keys(req.body).length > 0) {
      try {
        bodyString = JSON.stringify(sortObjectKeys(req.body));
      } catch {
        res.status(400).json({ error: 'Invalid payload structure' });
        return;
      }
      if (bodyString.length > MAX_SIGNED_BODY_BYTES) {
        res.status(400).json({ error: 'Invalid payload structure' });
        return;
      }
    }

    // The signed payload now binds the method, path and query string, not just
    // the body. Previously it was `body + timestamp + nonce`, so a signature
    // was valid for *any* endpoint — and every GET (empty body) signed the
    // same three fields, meaning nothing tied a captured signature to the
    // route it was produced for.
    const payload = [
      req.method.toUpperCase(),
      req.path,
      canonicalQuery(req.query as Record<string, any>),
      bodyString,
      timestamp,
      nonce,
    ].join('\n');

    const secret = getRequiredSecret('API_CLIENT_SECRET');
    const signatureBuffer = Buffer.from(signature, 'hex');

    const matches = (candidatePayload: string): boolean => {
      const expected = Buffer.from(
        crypto.createHmac('sha256', secret).update(candidatePayload).digest('hex'),
        'hex',
      );
      return signatureBuffer.length === expected.length && crypto.timingSafeEqual(signatureBuffer, expected);
    };

    let verified = matches(payload);

    // ── Transitional: accept the pre-binding payload shape ──────────────────
    // Builds already on users' phones sign `body + timestamp + nonce` with no
    // method/path/query. Rejecting those outright would 401 every request
    // from every installed copy of the app the moment this deploys. So the
    // legacy shape stays accepted until the new client version has rolled
    // out. Closed by default; set ALLOW_LEGACY_SIGNATURE=true only while a
    // pre-binding build is still in the field.
    //
    // Note this fallback only relaxes *payload binding* — the timestamp and
    // nonce checks above have already run, so legacy clients still get the
    // NaN-timestamp and future-timestamp fixes.
    if (!verified && process.env.ALLOW_LEGACY_SIGNATURE === 'true') {
      if (matches(bodyString + timestamp + nonce)) {
        verified = true;
        legacySignatureCount += 1;
        // Sampled so a fleet still on the old build can't flood the logs.
        if (legacySignatureCount % LEGACY_LOG_SAMPLE === 1) {
          logger.warn('Accepted legacy (unbound) request signature', {
            path: req.path,
            method: req.method,
            totalSinceBoot: legacySignatureCount,
          });
        }
      }
    }

    if (!verified) {
      res.status(401).json({ error: 'Invalid API signature' });
      return;
    }

    // Nonce consumption happens *after* signature verification: burning a
    // Redis key per unsigned request let anyone who found the endpoint fill
    // Redis without holding the secret.
    try {
      // Single atomic SET NX EX — the old SETNX-then-EXPIRE pair could leave a
      // permanent key behind if the process died between the two calls.
      const stored = await redisConnection.set(`nonce:${nonce}`, '1', 'EX', NONCE_TTL_SECONDS, 'NX');
      if (stored === null) {
        res.status(401).json({ error: 'Replay attack detected: nonce already used' });
        return;
      }
    } catch (error: any) {
      logger.error('Redis unavailable for nonce check, failing closed', { error: error?.message });
      res.status(503).json({ error: 'Service Unavailable (Security Check Failed)' });
      return;
    }

    next();
  } catch (error: any) {
    logger.error('Signature verification failed unexpectedly', { error: error?.message });
    res.status(500).json({ error: 'Signature verification failed' });
  }
};
