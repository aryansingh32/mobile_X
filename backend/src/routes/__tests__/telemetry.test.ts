// Telemetry is the app's hottest write path AND its most dangerous trust
// boundary: `count` arrives from the client and drives mission progress,
// which mints coins. These tests pin the caps so a later performance change
// can't quietly widen them — which is exactly the risk when the batching in
// this file was rewritten for throughput.

const mockPipeline = {
  incrby: jest.fn().mockReturnThis(),
  expire: jest.fn().mockReturnThis(),
  set: jest.fn().mockReturnThis(),
  exec: jest.fn(),
};

jest.mock('../../services/queueService', () => ({
  __esModule: true,
  redisConnection: { pipeline: jest.fn(() => mockPipeline) },
}));

jest.mock('../../config/db', () => ({ __esModule: true, default: {} }));
jest.mock('../../services/ledgerService', () => ({ __esModule: true, addLedgerEntry: jest.fn() }));
jest.mock('../../services/fraudService', () => ({ __esModule: true, logFraud: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../../utils/logger', () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

import {
  normalizeEvent,
  consumeDailyBudgets,
  EVENT_LIMITS,
  DAILY_EVENT_LIMITS,
  MAX_EVENTS_PER_BATCH,
  SERVER_TRACKED_EVENTS,
} from '../telemetry';
import { redisConnection } from '../../services/queueService';
import { logFraud } from '../../services/fraudService';

const mockedRedis = redisConnection as unknown as { pipeline: jest.Mock };

describe('telemetry — client input validation', () => {
  it('accepts a well-formed event', () => {
    expect(normalizeEvent({ eventType: 'SHORTS_WATCHED', count: 3 })).toEqual({
      eventType: 'SHORTS_WATCHED', count: 3,
    });
  });

  it('defaults a missing count to 1', () => {
    expect(normalizeEvent({ eventType: 'NEWS_READ' })).toEqual({ eventType: 'NEWS_READ', count: 1 });
  });

  // The original bug: `{ eventType, count = 1 } = req.body` went straight
  // into `increment: count`, so this completed every mission instantly.
  it('rejects the unbounded count that made this a coin faucet', () => {
    const result = normalizeEvent({ eventType: 'SHORTS_WATCHED', count: 999999999 });
    expect(result).toHaveProperty('error');
  });

  it('rejects a negative count, which would decrement progress', () => {
    expect(normalizeEvent({ eventType: 'NEWS_READ', count: -5 })).toHaveProperty('error');
  });

  it('rejects zero', () => {
    expect(normalizeEvent({ eventType: 'NEWS_READ', count: 0 })).toHaveProperty('error');
  });

  it('rejects a float', () => {
    expect(normalizeEvent({ eventType: 'NEWS_READ', count: 1.5 })).toHaveProperty('error');
  });

  it('rejects a numeric string', () => {
    expect(normalizeEvent({ eventType: 'NEWS_READ', count: '10' })).toHaveProperty('error');
  });

  it('rejects Infinity and NaN', () => {
    expect(normalizeEvent({ eventType: 'NEWS_READ', count: Infinity })).toHaveProperty('error');
    expect(normalizeEvent({ eventType: 'NEWS_READ', count: NaN })).toHaveProperty('error');
  });

  // eventType used to be passed unfiltered into a Missions lookup.
  it('rejects an unknown eventType', () => {
    expect(normalizeEvent({ eventType: 'GIVE_ME_COINS', count: 1 })).toEqual({ error: 'unknown eventType' });
  });

  it('rejects a missing eventType', () => {
    expect(normalizeEvent({})).toEqual({ error: 'missing eventType' });
    expect(normalizeEvent({ eventType: 123 })).toEqual({ error: 'missing eventType' });
  });

  it('enforces each event type at exactly its declared ceiling', () => {
    for (const [eventType, limit] of Object.entries(EVENT_LIMITS)) {
      if (SERVER_TRACKED_EVENTS.has(eventType)) continue;
      expect(normalizeEvent({ eventType, count: limit })).toEqual({ eventType, count: limit });
      expect(normalizeEvent({ eventType, count: limit + 1 })).toHaveProperty('error');
    }
  });

  // Ad and offerwall progress pays coins via missions, so it must come from
  // the server's verified credit, never from a client report.
  it('refuses client reports of server-tracked events', () => {
    for (const eventType of ['AD_WATCHED', 'ADS_WATCHED_DISCOVER', 'ADS_WATCHED_SHORTS', 'OFFERWALL']) {
      expect(normalizeEvent({ eventType, count: 1 })).toEqual({ error: 'server-tracked' });
    }
  });

  it('keeps the batch size bounded', () => {
    expect(MAX_EVENTS_PER_BATCH).toBeLessThanOrEqual(20);
  });
});

describe('telemetry — daily budgets', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedRedis.pipeline.mockReturnValue(mockPipeline);
  });

  const replies = (...totals: number[]) =>
    totals.flatMap((t) => [[null, t], [null, 1]]); // INCRBY then EXPIRE per entry

  it('grants the full amount while under the daily limit', async () => {
    mockPipeline.exec.mockResolvedValueOnce(replies(10));

    const granted = await consumeDailyBudgets(1, new Map([['NEWS_READ', 10]]));

    expect(granted.get('NEWS_READ')).toBe(10);
  });

  it('grants only the remainder when a request straddles the limit', async () => {
    const limit = DAILY_EVENT_LIMITS.NEWS_READ!;
    // Asked for 10, counter landed 5 past the ceiling → 5 should be allowed.
    mockPipeline.exec.mockResolvedValueOnce(replies(limit + 5));

    const granted = await consumeDailyBudgets(1, new Map([['NEWS_READ', 10]]));

    expect(granted.get('NEWS_READ')).toBe(5);
  });

  it('grants nothing once the budget is fully spent, and records it', async () => {
    const limit = DAILY_EVENT_LIMITS.NEWS_READ!;
    mockPipeline.exec.mockResolvedValueOnce(replies(limit + 500));

    const granted = await consumeDailyBudgets(1, new Map([['NEWS_READ', 10]]));

    expect(granted.get('NEWS_READ')).toBe(0);
    expect(logFraud).toHaveBeenCalledWith(
      1, 'TELEMETRY_DAILY_CAP_EXCEEDED', 'MEDIUM', expect.objectContaining({ eventType: 'NEWS_READ' }),
    );
  });

  it('clamps the counter back to the ceiling so it cannot inflate forever', async () => {
    const limit = DAILY_EVENT_LIMITS.NEWS_READ!;
    mockPipeline.exec.mockResolvedValueOnce(replies(limit + 500));

    await consumeDailyBudgets(1, new Map([['NEWS_READ', 10]]));

    expect(mockPipeline.set).toHaveBeenCalledWith(
      expect.stringContaining('telemetry_daily:1:NEWS_READ:'), String(limit), 'EX', expect.any(Number), 'XX',
    );
  });

  // The performance change this suite exists to guard.
  it('uses ONE pipeline for the whole batch, not two calls per event type', async () => {
    const batch = new Map([
      ['NEWS_READ', 1], ['SHORTS_WATCHED', 2], ['AD_WATCHED', 1], ['GAMES_PLAYED', 1],
    ]);
    mockPipeline.exec.mockResolvedValueOnce(replies(1, 2, 1, 1));

    await consumeDailyBudgets(1, batch);

    // One pipeline for the reads; no clamp pipeline needed here.
    expect(mockPipeline.incrby).toHaveBeenCalledTimes(4);
    expect(mockPipeline.expire).toHaveBeenCalledTimes(4);
    expect(mockPipeline.exec).toHaveBeenCalledTimes(1);
  });

  it('maps each reply back to the right event type', async () => {
    const batch = new Map([['NEWS_READ', 5], ['GAMES_PLAYED', 5]]);
    // NEWS_READ is fine; GAMES_PLAYED is over its (much lower) ceiling.
    mockPipeline.exec.mockResolvedValueOnce(replies(5, DAILY_EVENT_LIMITS.GAMES_PLAYED! + 5));

    const granted = await consumeDailyBudgets(1, batch);

    expect(granted.get('NEWS_READ')).toBe(5);
    expect(granted.get('GAMES_PLAYED')).toBe(0);
  });

  // Availability beats the fraud ceiling here — the per-request cap still
  // applies, so this cannot become unbounded.
  it('fails open to the per-request cap when Redis is down', async () => {
    mockPipeline.exec.mockRejectedValueOnce(new Error('ECONNREFUSED'));

    const granted = await consumeDailyBudgets(1, new Map([['NEWS_READ', 7]]));

    expect(granted.get('NEWS_READ')).toBe(7);
  });

  it('falls back to the requested amount when a single reply errored', async () => {
    mockPipeline.exec.mockResolvedValueOnce([[new Error('bad'), null], [null, 1]]);

    const granted = await consumeDailyBudgets(1, new Map([['NEWS_READ', 4]]));

    expect(granted.get('NEWS_READ')).toBe(4);
  });

  it('is a no-op for an empty batch', async () => {
    const granted = await consumeDailyBudgets(1, new Map());
    expect(granted.size).toBe(0);
    expect(mockedRedis.pipeline).not.toHaveBeenCalled();
  });
});
