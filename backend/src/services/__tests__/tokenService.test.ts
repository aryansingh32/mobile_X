// Regression tests for admin/app session separation.
//
// Before this, one 30-day `{ id }` JWT was issued by the mobile login and
// accepted everywhere, including every /api/admin route. A token lifted off a
// phone belonging to anyone with an admin role was a full admin credential
// for a month, and the only way to revoke it was rotating JWT_SECRET for the
// entire user base.

const mockRedis = {
  get: jest.fn(),
  set: jest.fn(),
};

jest.mock('../queueService', () => ({
  __esModule: true,
  redisConnection: mockRedis,
}));

jest.mock('../../utils/logger', () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

import jwt from 'jsonwebtoken';
import {
  APP_AUDIENCE,
  ADMIN_AUDIENCE,
  signAppToken,
  signAdminToken,
  verifyToken,
  isAdminSessionRevoked,
  revokeAdminJti,
  revokeAllAdminSessions,
  ADMIN_TOKEN_TTL_SECONDS,
} from '../tokenService';

const SECRET = 'test-jwt-secret';

describe('tokenService — audience separation', () => {
  const originalSecret = process.env.JWT_SECRET;

  beforeAll(() => { process.env.JWT_SECRET = SECRET; });
  afterAll(() => { process.env.JWT_SECRET = originalSecret; });

  beforeEach(() => {
    jest.clearAllMocks();
    mockRedis.get.mockResolvedValue(null);
    mockRedis.set.mockResolvedValue('OK');
  });

  it('issues app tokens in the app audience', () => {
    const claims = verifyToken(signAppToken(7), APP_AUDIENCE);
    expect(claims.id).toBe(7);
    expect(claims.aud).toBe(APP_AUDIENCE);
  });

  it('issues admin tokens in the admin audience, with a jti', () => {
    const { token, expiresIn } = signAdminToken(7);
    const claims = verifyToken(token, ADMIN_AUDIENCE);
    expect(claims.id).toBe(7);
    expect(claims.aud).toBe(ADMIN_AUDIENCE);
    expect(claims.jti).toEqual(expect.any(String));
    expect(expiresIn).toBe(ADMIN_TOKEN_TTL_SECONDS);
  });

  // The core of the fix: a phone's token must not open the admin panel.
  it('rejects an app token presented to an admin route', () => {
    const appToken = signAppToken(7);
    expect(() => verifyToken(appToken, ADMIN_AUDIENCE)).toThrow();
  });

  it('rejects an admin token presented to an app route', () => {
    const { token } = signAdminToken(7);
    expect(() => verifyToken(token, APP_AUDIENCE)).toThrow();
  });

  it('admin tokens expire in hours, not days', () => {
    const { token } = signAdminToken(7);
    const decoded = jwt.decode(token) as { exp: number; iat: number };
    expect(decoded.exp - decoded.iat).toBe(ADMIN_TOKEN_TTL_SECONDS);
    expect(decoded.exp - decoded.iat).toBeLessThanOrEqual(24 * 60 * 60);
  });

  describe('legacy (pre-audience) tokens', () => {
    const legacyToken = () => jwt.sign({ id: 7 }, SECRET, { expiresIn: '30d' });

    it('are accepted on app routes during the rollout', () => {
      const claims = verifyToken(legacyToken(), APP_AUDIENCE, true);
      expect(claims.id).toBe(7);
      expect(claims.aud).toBeUndefined();
    });

    it('are rejected on app routes once the allowance is turned off', () => {
      expect(() => verifyToken(legacyToken(), APP_AUDIENCE, false)).toThrow();
    });

    // The legacy allowance must never be a back door into the admin panel.
    it('never grant admin access, even with the allowance enabled', () => {
      expect(() => verifyToken(legacyToken(), ADMIN_AUDIENCE, true)).toThrow();
    });

    it('do not let a wrong-audience token slip through the legacy retry', () => {
      const { token } = signAdminToken(7);
      // Admin-audience token, checked against the app audience with the
      // legacy allowance on — must still be rejected, because it *has* an
      // audience and it is the wrong one.
      expect(() => verifyToken(token, APP_AUDIENCE, true)).toThrow();
    });
  });

  describe('revocation', () => {
    it('reports a jti-revoked session as revoked', async () => {
      mockRedis.get.mockImplementation((key: string) =>
        Promise.resolve(key.startsWith('revoked_jti:') ? '1' : null));

      const revoked = await isAdminSessionRevoked({
        id: 7, aud: ADMIN_AUDIENCE, jti: 'abc', iat: Math.floor(Date.now() / 1000),
      });
      expect(revoked).toBe(true);
    });

    it('reports a session issued before the user epoch as revoked', async () => {
      const now = Math.floor(Date.now() / 1000);
      mockRedis.get.mockImplementation((key: string) =>
        Promise.resolve(key.startsWith('admin_session_epoch:') ? String(now) : null));

      const revoked = await isAdminSessionRevoked({
        id: 7, aud: ADMIN_AUDIENCE, jti: 'abc', iat: now - 60,
      });
      expect(revoked).toBe(true);
    });

    it('allows a session issued after the user epoch', async () => {
      const now = Math.floor(Date.now() / 1000);
      mockRedis.get.mockImplementation((key: string) =>
        Promise.resolve(key.startsWith('admin_session_epoch:') ? String(now - 300) : null));

      const revoked = await isAdminSessionRevoked({
        id: 7, aud: ADMIN_AUDIENCE, jti: 'abc', iat: now,
      });
      expect(revoked).toBe(false);
    });

    it('allows a clean session', async () => {
      const revoked = await isAdminSessionRevoked({
        id: 7, aud: ADMIN_AUDIENCE, jti: 'abc', iat: Math.floor(Date.now() / 1000),
      });
      expect(revoked).toBe(false);
    });

    // Opposite call from fraudMiddleware, which fails open: this path is
    // privileged and low-volume, so an unverifiable session is refused.
    it('fails closed when Redis is unreachable', async () => {
      mockRedis.get.mockRejectedValue(new Error('ECONNREFUSED'));

      await expect(isAdminSessionRevoked({
        id: 7, aud: ADMIN_AUDIENCE, jti: 'abc', iat: Math.floor(Date.now() / 1000),
      })).rejects.toThrow();
    });

    it('writes a jti denylist entry bounded by the token lifetime', async () => {
      const exp = Math.floor(Date.now() / 1000) + 600;
      await revokeAdminJti('abc', exp);

      expect(mockRedis.set).toHaveBeenCalledWith(
        'revoked_jti:abc', '1', 'EX', expect.any(Number),
      );
      const ttl = mockRedis.set.mock.calls[0]![3];
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(600);
    });

    it('writes a session epoch when revoking all of a user\'s sessions', async () => {
      await revokeAllAdminSessions(7);
      expect(mockRedis.set).toHaveBeenCalledWith(
        'admin_session_epoch:7', expect.any(String), 'EX', ADMIN_TOKEN_TTL_SECONDS,
      );
    });
  });
});
