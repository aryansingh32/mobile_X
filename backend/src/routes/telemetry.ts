import { Router } from 'express';
import { authenticate } from '../middlewares/authMiddleware';
import logger from '../utils/logger';
import requestIp from 'request-ip';
import { redisConnection } from '../services/queueService';
import { applyMissionProgress } from '../services/missionService';
import { logFraud } from '../services/fraudService';

const router = Router();

// ── Client-reportable events ─────────────────────────────────────────────────
// This is the trust boundary. `count` arrives from the client and drives both
// lifetime metrics and mission progress — and crossing a mission's targetCount
// mints real coins — so an unbounded value here is a direct coin faucet
// (previously `{ eventType, count = 1 } = req.body` went straight into
// `increment: count` with no validation at all).
//
// Anything not listed here is rejected outright: `eventType` was also being
// passed unfiltered into a `missions.findMany({ metricType: eventType })`
// lookup. An admin creating a mission must use one of these metricTypes —
// they're the only signals the client can actually produce.
//
// The per-event ceiling is "the most this could plausibly accumulate between
// two flushes of the client's queue" (see flushTelemetryQueue in
// useAppStore.ts, which coalesces repeats of the same eventType into one
// entry), not "the most someone could earn in a day" — that's the separate
// daily cap below.
export const EVENT_LIMITS: Record<string, number> = {
  SCREENTIME_MIN: 60,
  NEWS_READ: 50,
  ADS_WATCHED_DISCOVER: 50,
  ADS_WATCHED_SHORTS: 50,
  AD_WATCHED: 50,
  SHORTS_WATCHED: 100,
  GAMES_PLAYED: 25,
  OFFERWALL: 25,
};

// Per-user, per-eventType ceiling for a single UTC day. The per-request cap
// alone only slows a scripted client down — it can still loop. This is what
// actually bounds total fabricated progress. Deliberately generous: these are
// fraud ceilings, not product limits, and a real user should never reach one.
export const DAILY_EVENT_LIMITS: Record<string, number> = {
  SCREENTIME_MIN: 16 * 60, // 16h of screentime in one day
  NEWS_READ: 300,
  ADS_WATCHED_DISCOVER: 300,
  ADS_WATCHED_SHORTS: 300,
  AD_WATCHED: 300,
  SHORTS_WATCHED: 2000,
  GAMES_PLAYED: 200,
  OFFERWALL: 100,
};

export const MAX_EVENTS_PER_BATCH = 20;

/**
 * Ad-watch metrics are credited by the server from the verified AdMob SSV
 * callback (rewardsController -> recordServerMetric), not taken from the
 * client: a modified client could otherwise report ad views it never watched
 * and complete coin-paying ad missions. Client reports of these are ignored.
 */
// Offerwall progress likewise comes from an approved completion or a verified
// network postback, not from the self-attested submit.
export const SERVER_TRACKED_EVENTS = new Set(['AD_WATCHED', 'ADS_WATCHED_DISCOVER', 'ADS_WATCHED_SHORTS', 'OFFERWALL']);

type NormalizedEvent = { eventType: string; count: number };

/**
 * Validates one client-supplied event. Returns the clamped event or a reason
 * string — never throws, so a bad entry in a batch can be reported per-event
 * rather than failing the whole request.
 */
export const normalizeEvent = (raw: any): NormalizedEvent | { error: string } => {
  const eventType = typeof raw?.eventType === 'string' ? raw.eventType : '';
  if (!eventType) return { error: 'missing eventType' };

  if (SERVER_TRACKED_EVENTS.has(eventType)) return { error: 'server-tracked' };
  const maxPerRequest = EVENT_LIMITS[eventType];
  if (maxPerRequest === undefined) return { error: 'unknown eventType' };

  // `count` defaults to 1, but an explicitly-supplied value must be a real
  // positive integer — not a float, not a numeric string, not Infinity, not
  // negative (which would *decrement* lifetime metrics and mission progress).
  const rawCount = raw?.count;
  const count = rawCount === undefined ? 1 : rawCount;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1) {
    return { error: 'count must be a positive integer' };
  }
  if (count > maxPerRequest) {
    return { error: `count exceeds per-request limit of ${maxPerRequest}` };
  }

  return { eventType, count };
};

/**
 * Consumes `count` from this user's daily budget for `eventType`, returning
 * how much was actually granted (0 if the budget is already spent).
 *
 * Fails *open* to the per-request cap if Redis is unavailable: the daily cap
 * is a fraud ceiling, and taking telemetry — and therefore mission progress —
 * down for every honest user during a Redis blip is the worse outcome. The
 * per-request cap in normalizeEvent() still applies in that case.
 */
const DAILY_KEY_TTL_SECONDS = 48 * 3600;

export const consumeDailyBudgets = async (
  userId: number,
  requests: Map<string, number>,
): Promise<Map<string, number>> => {
  const day = new Date().toISOString().slice(0, 10);
  const entries = [...requests.entries()];
  const granted = new Map<string, number>();

  if (entries.length === 0) return granted;

  try {
    // One pipelined round trip for the whole batch instead of two per event
    // type (INCRBY + EXPIRE). At 8 event types that's 16 sequential Redis
    // round trips collapsed into 1.
    //
    // EXPIRE is issued unconditionally rather than only on first write: the
    // key name already contains the date, so refreshing its TTL can't extend
    // a day's budget into the next day, and checking first would mean waiting
    // on the INCRBY result before pipelining.
    const pipeline = redisConnection.pipeline();
    for (const [eventType, count] of entries) {
      const key = `telemetry_daily:${userId}:${eventType}:${day}`;
      pipeline.incrby(key, count);
      pipeline.expire(key, DAILY_KEY_TTL_SECONDS);
    }
    const replies = await pipeline.exec();

    const overspent: { eventType: string; limit: number; attempted: number }[] = [];
    const clampPipeline = redisConnection.pipeline();
    let needsClamp = false;

    entries.forEach(([eventType, count], i) => {
      const limit = DAILY_EVENT_LIMITS[eventType];
      if (limit === undefined) {
        granted.set(eventType, count);
        return;
      }

      // pipeline.exec() returns [err, value] pairs in command order; INCRBY
      // for entry i sits at index i*2.
      const reply = replies?.[i * 2];
      const total = reply && !reply[0] ? Number(reply[1]) : NaN;

      if (!Number.isFinite(total)) {
        // Couldn't read the counter — fall back to the per-request cap, which
        // normalizeEvent has already enforced.
        granted.set(eventType, count);
        return;
      }

      if (total <= limit) {
        granted.set(eventType, count);
        return;
      }

      const allowed = Math.max(0, count - (total - limit));
      granted.set(eventType, allowed);

      if (allowed === 0) {
        // Re-assert the ceiling so a long run of rejected requests doesn't
        // inflate the counter unboundedly past the limit.
        clampPipeline.set(
          `telemetry_daily:${userId}:${eventType}:${day}`,
          String(limit), 'EX', DAILY_KEY_TTL_SECONDS, 'XX',
        );
        needsClamp = true;
        overspent.push({ eventType, limit, attempted: count });
      }
    });

    if (needsClamp) await clampPipeline.exec();

    // Fire-and-forget: a fraud record must never add latency to the hot path.
    for (const o of overspent) {
      void logFraud(userId, 'TELEMETRY_DAILY_CAP_EXCEEDED', 'MEDIUM', o).catch(() => undefined);
    }

    return granted;
  } catch (error: any) {
    // Fails *open* to the per-request cap: the daily cap is a fraud ceiling,
    // and taking telemetry — and therefore mission progress — down for every
    // honest user during a Redis blip is the worse outcome.
    logger.warn('Telemetry daily cap check failed, falling back to per-request cap', {
      userId, error: error?.message,
    });
    return new Map(entries);
  }
};

/**
 * Validates, budgets and applies a list of events. Shared by /track and
 * /batch so the two can never drift apart on what they accept.
 */
async function handleEvents(userId: number, clientIp: string, rawEvents: any[]) {
  const results: { eventType: string; success: boolean; error?: string }[] = [];

  // Coalesce duplicates up front: sending the same eventType 20 times in one
  // batch would otherwise multiply the per-request cap by 20.
  const merged = new Map<string, number>();
  for (const raw of rawEvents) {
    const normalized = normalizeEvent(raw);
    if ('error' in normalized) {
      results.push({ eventType: String(raw?.eventType ?? 'unknown'), success: false, error: normalized.error });
      continue;
    }
    const previous = merged.get(normalized.eventType) ?? 0;
    merged.set(normalized.eventType, Math.min(previous + normalized.count, EVENT_LIMITS[normalized.eventType]!));
  }

  // Budgets for the whole batch resolve in one pipelined Redis round trip.
  const granted = await consumeDailyBudgets(userId, merged);

  const applicable = new Map<string, number>();
  for (const [eventType] of merged) {
    const allowed = granted.get(eventType) ?? 0;
    if (allowed <= 0) {
      results.push({ eventType, success: false, error: 'daily limit reached' });
      continue;
    }
    applicable.set(eventType, allowed);
  }

  if (applicable.size > 0) {
    try {
      await applyMissionProgress(userId, clientIp, applicable);
      for (const [eventType] of applicable) results.push({ eventType, success: true });
    } catch (err: any) {
      // The batch is applied as a unit now, so a failure is reported against
      // every event in it rather than silently succeeding for some.
      logger.error('Telemetry batch processing failed', {
        userId, eventTypes: [...applicable.keys()], error: err?.message,
      });
      for (const [eventType] of applicable) {
        results.push({ eventType, success: false, error: 'processing failed' });
      }
    }
  }

  return results;
}

// ── POST /track — single event (backward compatible) ─────────────────────────
router.post('/track', authenticate, async (req: any, res) => {
  const clientIp = requestIp.getClientIp(req) || 'unknown';
  const results = await handleEvents(req.user.id, clientIp, [req.body]);
  const only = results[0];

  if (only && !only.success) {
    // Genuine client mistakes (bad eventType/count) are a 400; a hit daily cap
    // or a server-side failure is not something the client can fix by editing
    // its payload, so don't tell it to.
    const isClientError = only.error !== 'processing failed' && only.error !== 'daily limit reached' && only.error !== 'server-tracked';
    res.status(isClientError ? 400 : 200).json({ success: false, error: only.error });
    return;
  }

  res.json({ success: true });
});

// ── POST /batch — multiple events in one HTTP round-trip ─────────────────────
// Replaces the client's per-event sequential loop. Each event is processed
// independently so a single failure doesn't abort the rest.
router.post('/batch', authenticate, async (req: any, res) => {
  const { events } = req.body;

  if (!Array.isArray(events) || events.length === 0) {
    return res.status(400).json({ error: 'events must be a non-empty array' });
  }
  if (events.length > MAX_EVENTS_PER_BATCH) {
    // Unbounded before this: the array length was never checked, so a single
    // request could pin the event loop with thousands of DB round-trips.
    return res.status(400).json({ error: `events may contain at most ${MAX_EVENTS_PER_BATCH} entries` });
  }

  const clientIp = requestIp.getClientIp(req) || 'unknown';
  const results = await handleEvents(req.user.id, clientIp, events);

  res.json({ success: true, results });
});

export default router;
