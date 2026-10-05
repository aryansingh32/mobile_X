// Launch-scale regression tests.
//
// The original middleware shadow-banned any user sharing an IP with three
// others on their SECOND request, and wrote a FraudIncident row on every
// request because `x-forwarded-for.includes(',')` is always true behind a
// proxy. Both are silent, both scale with traffic, and both would have hit
// the majority of real users on mobile data. These tests exist so neither
// can come back.

const mockRedis = {
  sadd: jest.fn(),
  expire: jest.fn(),
  scard: jest.fn(),
  smembers: jest.fn(),
  incr: jest.fn(),
  set: jest.fn(),
};

jest.mock('../../services/queueService', () => ({ __esModule: true, redisConnection: mockRedis }));

const mockUserUpdate = jest.fn();
jest.mock('../../config/db', () => ({
  __esModule: true,
  default: { user: { update: (...a: unknown[]) => mockUserUpdate(...a) } },
}));

jest.mock('../../services/fraudService', () => ({
  __esModule: true,
  logFraud: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../utils/logger', () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

import { fraudDetectionMiddleware } from '../fraudMiddleware';
import { logFraud } from '../../services/fraudService';

const makeRes = () => {
  const res: any = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};

const makeReq = (o: any = {}) => ({
  headers: o.headers ?? {},
  authUserId: o.authUserId,
  clientIp: o.clientIp ?? '203.0.113.9',
  clientIpHash: o.clientIpHash ?? 'hash',
  user: o.user,
});

describe('fraudDetectionMiddleware — behaviour behind NAT and proxies', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRedis.sadd.mockResolvedValue(1);
    mockRedis.expire.mockResolvedValue(1);
    mockRedis.scard.mockResolvedValue(1);
    mockRedis.smembers.mockResolvedValue([]);
    mockRedis.incr.mockResolvedValue(1);
    mockRedis.set.mockResolvedValue('OK');
    mockUserUpdate.mockResolvedValue({});
  });

  it('lets an ordinary request through', async () => {
    const next = jest.fn();
    await fraudDetectionMiddleware(makeReq({ authUserId: 7 }), makeRes(), next);
    expect(next).toHaveBeenCalled();
  });

  // The headline bug: four accounts on one router is a family, not a farm.
  it('does not penalise a user sharing an IP with a handful of accounts', async () => {
    mockRedis.scard.mockResolvedValue(4);

    await fraudDetectionMiddleware(makeReq({ authUserId: 7 }), makeRes(), jest.fn());

    expect(mockUserUpdate).not.toHaveBeenCalled();
    expect(logFraud).not.toHaveBeenCalledWith(
      expect.anything(), 'MULTI_ACCOUNT_IP', expect.anything(), expect.anything(),
    );
  });

  it('never raises risk more than once per user/IP/day, however many requests', async () => {
    mockRedis.scard.mockResolvedValue(500); // carrier-grade NAT
    // SET NX succeeds once, then returns null for the rest of the day.
    mockRedis.set.mockResolvedValueOnce('OK').mockResolvedValue(null);

    for (let i = 0; i < 25; i++) {
      await fraudDetectionMiddleware(makeReq({ authUserId: 7 }), makeRes(), jest.fn());
    }

    // Previously this was 25 increments of +50 => riskScore 1250 and a
    // shadow-ban on request #2.
    expect(mockUserUpdate).toHaveBeenCalledTimes(1);
    expect(mockUserUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { riskScore: { increment: expect.any(Number) } } }),
    );
  });

  it('raises risk by a small amount, not enough to shadow-ban on its own', async () => {
    mockRedis.scard.mockResolvedValue(500);

    await fraudDetectionMiddleware(makeReq({ authUserId: 7 }), makeRes(), jest.fn());

    const increment = mockUserUpdate.mock.calls[0]![0].data.riskScore.increment;
    // Shadow-ban threshold elsewhere is riskScore > 80.
    expect(increment).toBeLessThanOrEqual(20);
  });

  // The middleware must no longer be able to shadow-ban anyone by itself.
  it('never writes shadowBanned', async () => {
    mockRedis.scard.mockResolvedValue(5000);

    for (let i = 0; i < 10; i++) {
      mockRedis.set.mockResolvedValueOnce('OK');
      await fraudDetectionMiddleware(makeReq({ authUserId: 7 }), makeRes(), jest.fn());
    }

    for (const call of mockUserUpdate.mock.calls) {
      expect(call[0].data).not.toHaveProperty('shadowBanned');
    }
  });

  describe('proxy/VPN heuristic', () => {
    it('does not flag the hop our own edge proxy adds', async () => {
      await fraudDetectionMiddleware(
        makeReq({ authUserId: 7, headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.5' } }),
        makeRes(), jest.fn(),
      );

      expect(logFraud).not.toHaveBeenCalledWith(
        expect.anything(), 'PROXY_OR_VPN_DETECTED', expect.anything(), expect.anything(),
      );
    });

    it('still flags an genuinely extra upstream hop', async () => {
      await fraudDetectionMiddleware(
        makeReq({ authUserId: 7, headers: { 'x-forwarded-for': '198.51.100.7, 203.0.113.9, 10.0.0.5' } }),
        makeRes(), jest.fn(),
      );

      expect(logFraud).toHaveBeenCalledWith(
        7, 'PROXY_OR_VPN_DETECTED', 'LOW', expect.objectContaining({ hops: 3 }),
      );
    });

    it('records a proxy detection once a day, not once a request', async () => {
      mockRedis.set.mockResolvedValueOnce('OK').mockResolvedValue(null);
      const headers = { 'x-forwarded-for': '198.51.100.7, 203.0.113.9, 10.0.0.5' };

      for (let i = 0; i < 20; i++) {
        await fraudDetectionMiddleware(makeReq({ authUserId: 7, headers }), makeRes(), jest.fn());
      }

      const proxyCalls = (logFraud as jest.Mock).mock.calls
        .filter((c) => c[1] === 'PROXY_OR_VPN_DETECTED');
      expect(proxyCalls).toHaveLength(1);
    });
  });

  it('still throttles a genuine request flood', async () => {
    mockRedis.incr.mockResolvedValue(301);
    const res = makeRes();
    const next = jest.fn();

    await fraudDetectionMiddleware(makeReq({ authUserId: 7 }), res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(429);
  });

  it('fails open when Redis is unavailable', async () => {
    mockRedis.scard.mockRejectedValue(new Error('ECONNREFUSED'));
    mockRedis.incr.mockRejectedValue(new Error('ECONNREFUSED'));
    const next = jest.fn();

    await fraudDetectionMiddleware(makeReq({ authUserId: 7 }), makeRes(), next);

    expect(next).toHaveBeenCalled();
  });
});
