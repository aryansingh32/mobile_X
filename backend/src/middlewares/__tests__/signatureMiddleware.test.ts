// Regression tests for the request-signing bypasses.
//
// Three separate holes existed here:
//  1. `parseInt(timestamp)` on a non-numeric header yields NaN, and the guard
//     `now - NaN > MAX_AGE` is false — so any garbage timestamp skipped expiry
//     entirely.
//  2. Only the *past* was bounded, so a far-future timestamp never expired.
//  3. The signed payload was `body + timestamp + nonce`, binding neither the
//     method, the path, nor the query string — one valid signature was valid
//     for every endpoint, and every GET signed an identical payload shape.

jest.mock('../../services/queueService', () => ({
  __esModule: true,
  redisConnection: { set: jest.fn() },
}));

jest.mock('../../utils/logger', () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

import crypto from 'crypto';
import { verifyApiSignature } from '../signatureMiddleware';
import { redisConnection } from '../../services/queueService';

const SECRET = 'test-api-client-secret';
const mockedRedis = redisConnection as unknown as { set: jest.Mock };

const sortObjectKeys = (obj: any): any => {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(sortObjectKeys);
  return Object.keys(obj).sort().reduce((acc: any, key) => {
    acc[key] = sortObjectKeys(obj[key]);
    return acc;
  }, {});
};

const canonicalQuery = (query: Record<string, any>): string => {
  const parts: string[] = [];
  for (const key of Object.keys(query).sort()) {
    const value = query[key];
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) for (const item of value) parts.push(`${key}=${String(item)}`);
    else parts.push(`${key}=${String(value)}`);
  }
  return parts.join('&');
};

/** Produces a correct signature the way the mobile client does. */
const sign = (opts: {
  method: string; path: string; query?: Record<string, any>; body?: any;
  timestamp: string; nonce: string; secret?: string;
}) => {
  const bodyString = opts.body && Object.keys(opts.body).length > 0
    ? JSON.stringify(sortObjectKeys(opts.body))
    : '';
  const payload = [
    opts.method.toUpperCase(),
    opts.path,
    canonicalQuery(opts.query ?? {}),
    bodyString,
    opts.timestamp,
    opts.nonce,
  ].join('\n');
  return crypto.createHmac('sha256', opts.secret ?? SECRET).update(payload).digest('hex');
};

const makeReq = (o: any = {}) => ({
  method: o.method ?? 'GET',
  path: o.path ?? '/api/users/profile',
  query: o.query ?? {},
  body: o.body ?? {},
  headers: {
    'x-api-signature': o.signature,
    'x-api-timestamp': o.timestamp,
    'x-api-nonce': o.nonce,
    ...(o.headers ?? {}),
  },
}) as any;

const makeRes = () => {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};

/** Builds a fully valid request, then applies `mutate` to break one thing. */
const validRequest = (overrides: any = {}) => {
  const timestamp = String(Date.now());
  const nonce = 'a'.repeat(32);
  const base = {
    method: 'POST',
    path: '/api/rewards/ad',
    query: {},
    body: { adType: 'BANNER', adSessionId: 'sess-1' },
    timestamp,
    nonce,
    ...overrides,
  };
  return { ...base, signature: overrides.signature ?? sign(base) };
};

describe('verifyApiSignature', () => {
  const originalSecret = process.env.API_CLIENT_SECRET;

  beforeAll(() => { process.env.API_CLIENT_SECRET = SECRET; });
  afterAll(() => { process.env.API_CLIENT_SECRET = originalSecret; });

  beforeEach(() => {
    jest.clearAllMocks();
    mockedRedis.set.mockResolvedValue('OK'); // nonce accepted by default
  });

  it('accepts a correctly signed request', async () => {
    const req = makeReq(validRequest());
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });

  it('accepts a correctly signed request that carries a query string', async () => {
    const req = makeReq(validRequest({
      method: 'GET', path: '/api/shorts/trending', query: { limit: '20' }, body: {},
    }));
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  // ── Bug 1: NaN timestamp bypassed the expiry window ────────────────────────
  it('rejects a non-numeric timestamp instead of treating it as unexpired', async () => {
    const req = makeReq(validRequest({ timestamp: 'not-a-number' }));
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid timestamp' });
  });

  // ── Bug 2: the future was unbounded ────────────────────────────────────────
  it('rejects a far-future timestamp that would otherwise never expire', async () => {
    const farFuture = String(Date.now() + 365 * 24 * 60 * 60 * 1000);
    const req = makeReq(validRequest({ timestamp: farFuture }));
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: 'Request timestamp is too far in the future' });
  });

  it('still rejects an expired timestamp', async () => {
    const stale = String(Date.now() - 10 * 60 * 1000);
    const req = makeReq(validRequest({ timestamp: stale }));
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(res.json).toHaveBeenCalledWith({ error: 'Request timestamp expired' });
  });

  it('tolerates small clock skew in the client', async () => {
    const slightlyAhead = String(Date.now() + 20 * 1000);
    const req = makeReq(validRequest({ timestamp: slightlyAhead }));
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  // ── Bug 3: the signature did not bind method / path / query ────────────────
  it('rejects a signature captured from a different path', async () => {
    const signed = validRequest({ path: '/api/users/profile' });
    // Same signature, pointed at the reward endpoint instead.
    const req = makeReq({ ...signed, path: '/api/rewards/ad' });
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid API signature' });
  });

  it('rejects a signature captured from a different method', async () => {
    const signed = validRequest({ method: 'GET', body: {} });
    const req = makeReq({ ...signed, method: 'DELETE' });
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid API signature' });
  });

  it('rejects a tampered query string', async () => {
    const signed = validRequest({ method: 'GET', path: '/api/wallet/history', query: { limit: '20' }, body: {} });
    const req = makeReq({ ...signed, query: { limit: '10000' } });
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid API signature' });
  });

  it('rejects a tampered body', async () => {
    const signed = validRequest({ body: { adType: 'BANNER', adSessionId: 'sess-1' } });
    const req = makeReq({ ...signed, body: { adType: 'REWARDED', adSessionId: 'sess-1' } });
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid API signature' });
  });

  it('rejects a signature made with the wrong secret', async () => {
    const req = makeReq(validRequest({ secret: 'wrong-secret' }));
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid API signature' });
  });

  // ── Input hardening ────────────────────────────────────────────────────────
  it('rejects a malformed (non-hex) signature rather than letting Buffer truncate it', async () => {
    const req = makeReq(validRequest({ signature: 'zz' + 'a'.repeat(62) }));
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(res.json).toHaveBeenCalledWith({ error: 'Malformed API signature' });
  });

  it('rejects an over-long nonce before it reaches Redis', async () => {
    const req = makeReq(validRequest({ nonce: 'n'.repeat(500) }));
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid nonce' });
    expect(mockedRedis.set).not.toHaveBeenCalled();
  });

  it('rejects missing headers', async () => {
    const req = makeReq({ signature: undefined, timestamp: undefined, nonce: undefined });
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(res.json).toHaveBeenCalledWith({ error: 'Missing API signature, timestamp, or nonce' });
  });

  // ── Replay protection ──────────────────────────────────────────────────────
  it('rejects a replayed nonce', async () => {
    mockedRedis.set.mockResolvedValue(null); // SET NX returns null when the key exists
    const req = makeReq(validRequest());
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ error: 'Replay attack detected: nonce already used' });
  });

  it('consumes the nonce atomically with a single SET NX EX', async () => {
    const req = makeReq(validRequest());
    await verifyApiSignature(req, makeRes(), jest.fn());

    expect(mockedRedis.set).toHaveBeenCalledTimes(1);
    expect(mockedRedis.set).toHaveBeenCalledWith(expect.stringMatching(/^nonce:/), '1', 'EX', 360, 'NX');
  });

  it('does not burn a Redis key for an unsigned request', async () => {
    const req = makeReq(validRequest({ secret: 'wrong-secret' }));
    await verifyApiSignature(req, makeRes(), jest.fn());

    expect(mockedRedis.set).not.toHaveBeenCalled();
  });

  // ── Transitional legacy-signature acceptance ──────────────────────────────
  // Builds already installed on phones sign `body + timestamp + nonce`.
  describe('legacy signature compatibility', () => {
    afterEach(() => { delete process.env.ALLOW_LEGACY_SIGNATURE; });

    const legacySign = (body: any, timestamp: string, nonce: string) => {
      const bodyString = body && Object.keys(body).length > 0 ? JSON.stringify(sortObjectKeys(body)) : '';
      return crypto.createHmac('sha256', SECRET).update(bodyString + timestamp + nonce).digest('hex');
    };

    it('accepts an old-client signature while the transition flag is on', async () => {
      process.env.ALLOW_LEGACY_SIGNATURE = 'true';
      const timestamp = String(Date.now());
      const nonce = 'b'.repeat(32);
      const body = { adType: 'BANNER', adSessionId: 'sess-1' };
      const req = makeReq({
        method: 'POST', path: '/api/rewards/ad', body, timestamp, nonce,
        signature: legacySign(body, timestamp, nonce),
      });
      const res = makeRes();
      const next = jest.fn();

      await verifyApiSignature(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
    });

    it('rejects an old-client signature unless ALLOW_LEGACY_SIGNATURE=true (closed by default)', async () => {
      delete process.env.ALLOW_LEGACY_SIGNATURE;
      const timestamp = String(Date.now());
      const nonce = 'c'.repeat(32);
      const body = { adType: 'BANNER', adSessionId: 'sess-1' };
      const req = makeReq({
        method: 'POST', path: '/api/rewards/ad', body, timestamp, nonce,
        signature: legacySign(body, timestamp, nonce),
      });
      const res = makeRes();
      const next = jest.fn();

      await verifyApiSignature(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({ error: 'Invalid API signature' });
      delete process.env.ALLOW_LEGACY_SIGNATURE;
    });

    it('still enforces the timestamp fixes for legacy clients', async () => {
      process.env.ALLOW_LEGACY_SIGNATURE = 'true';
      const timestamp = 'not-a-number';
      const nonce = 'd'.repeat(32);
      const req = makeReq({
        method: 'POST', path: '/api/rewards/ad', body: {}, timestamp, nonce,
        signature: legacySign({}, timestamp, nonce),
      });
      const res = makeRes();
      const next = jest.fn();

      await verifyApiSignature(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.json).toHaveBeenCalledWith({ error: 'Invalid timestamp' });
    });
  });

  it('fails closed when Redis is unavailable', async () => {
    mockedRedis.set.mockRejectedValue(new Error('ECONNREFUSED'));
    const req = makeReq(validRequest());
    const res = makeRes();
    const next = jest.fn();

    await verifyApiSignature(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(503);
  });
});
