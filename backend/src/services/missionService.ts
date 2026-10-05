import prisma from '../config/db';
import { addLedgerEntry } from './ledgerService';
import logger from '../utils/logger';

/** 00:00 UTC today — the boundary for every "daily" thing in the app. */
export const utcDayStart = (date = new Date()): Date => {
  const d = new Date(date);
  d.setUTCHours(0, 0, 0, 0);
  return d;
};

const dayKey = (date = new Date()): string => date.toISOString().slice(0, 10);

/** Missions currently live: active and inside their optional schedule window. */
export const liveMissionWhere = (now = new Date()) => ({
  isActive: true,
  AND: [
    { OR: [{ activeFrom: null }, { activeFrom: { lte: now } }] },
    { OR: [{ activeTo: null }, { activeTo: { gte: now } }] },
  ],
});

/**
 * Lifetime metric each event feeds. Several event types share a column
 * (all ad events feed lifetimeAdsWatched), so increments are summed.
 */
export const USER_METRIC_FIELD: Record<string, string> = {
  SCREENTIME_MIN: 'lifetimeScreentimeMin',
  NEWS_READ: 'lifetimeNewsReads',
  ADS_WATCHED_DISCOVER: 'lifetimeAdsWatched',
  ADS_WATCHED_SHORTS: 'lifetimeAdsWatched',
  AD_WATCHED: 'lifetimeAdsWatched',
  SHORTS_WATCHED: 'lifetimeShortsWatched',
  GAMES_PLAYED: 'lifetimeGamesPlayed',
  OFFERWALL: 'lifetimeOfferwallTasks',
};

/**
 * Applies metric counts to lifetime stats and mission progress, and pays out
 * any mission that crosses its target.
 *
 * DAILY missions reset at 00:00 UTC: a row whose periodStart is older than
 * today (or null, for rows written before periods existed) has its progress
 * and completion cleared before today's counts are added, and the payout
 * idempotency key includes the day. Previously there was one row per user per
 * mission forever, so a "daily" mission could be completed exactly once.
 *
 * Concurrency: the reset is a conditional UPDATE, so of two concurrent flushes
 * only the first re-evaluates as stale (the second blocks on the row lock, then
 * sees today's periodStart). The completion flip is also conditional
 * (completedAt: null), so exactly one request pays.
 */
export const applyMissionProgress = async (
  userId: number,
  clientIp: string,
  counts: Map<string, number>,
): Promise<void> => {
  const eventTypes = [...counts.keys()];
  if (eventTypes.length === 0) return;

  const metricIncrements: Record<string, number> = {};
  for (const [eventType, count] of counts) {
    const field = USER_METRIC_FIELD[eventType];
    if (field) metricIncrements[field] = (metricIncrements[field] ?? 0) + count;
  }

  const userUpdate = Object.keys(metricIncrements).length > 0
    ? prisma.user.update({
        where: { id: userId },
        data: Object.fromEntries(
          Object.entries(metricIncrements).map(([field, inc]) => [field, { increment: inc }]),
        ),
      })
    : null;

  const now = new Date();
  const today = utcDayStart(now);
  const [missions] = await Promise.all([
    prisma.missions.findMany({ where: { ...liveMissionWhere(now), metricType: { in: eventTypes } } }),
    userUpdate,
  ]);
  if (missions.length === 0) return;

  const dailyIds = missions.filter((m) => m.type === 'DAILY').map((m) => m.id);

  const progressRows = await prisma.$transaction(async (tx) => {
    if (dailyIds.length > 0) {
      await tx.userMissions.updateMany({
        where: {
          userId,
          missionId: { in: dailyIds },
          OR: [{ periodStart: null }, { periodStart: { lt: today } }],
        },
        data: { progress: 0, completedAt: null, periodStart: today },
      });
    }
    const rows = [];
    for (const mission of missions) {
      const count = counts.get(mission.metricType) ?? 0;
      rows.push(await tx.userMissions.upsert({
        where: { userId_missionId: { userId, missionId: mission.id } },
        create: {
          userId,
          missionId: mission.id,
          progress: count,
          periodStart: mission.type === 'DAILY' ? today : null,
        },
        update: { progress: { increment: count } },
      }));
    }
    return rows;
  });

  const crossed = missions
    .map((mission, i) => ({ mission, row: progressRows[i]! }))
    .filter(({ mission, row }) => !row.completedAt && row.progress >= mission.targetCount);

  for (const { mission, row } of crossed) {
    const claimed = await prisma.userMissions.updateMany({
      where: { id: row.id, completedAt: null },
      data: { completedAt: new Date() },
    });
    if (claimed.count !== 1) continue;

    const payoutKey = mission.type === 'DAILY' ? `mission-${mission.id}-${dayKey(now)}` : `mission-${mission.id}`;
    try {
      await prisma.$transaction(async (tx) => {
        if (mission.rewardCoins > 0) {
          // Through addLedgerEntry for the SHADOW_ prefix, the row lock and a
          // stable idempotency key.
          await addLedgerEntry(userId, mission.rewardCoins, 'MISSION_COMPLETED', clientIp, payoutKey, undefined, tx);
        }
        await tx.user.update({
          where: { id: userId },
          data: { xp: { increment: mission.rewardXp }, totalCoinsEarned: { increment: Math.max(0, mission.rewardCoins) } },
        });
      });
    } catch (error: any) {
      if (error?.code !== 'P2002') {
        logger.error('Mission payout failed', { userId, missionId: mission.id, error: error?.message });
        throw error;
      }
    }
  }
};

/**
 * Progress for metrics the server itself has verified (an SSV-credited ad, a
 * referral that was actually applied). Never throws: a mission bookkeeping
 * failure must not fail the reward it rides on.
 */
export const recordServerMetric = async (userId: number, counts: Record<string, number>, source = 'system'): Promise<void> => {
  try {
    await applyMissionProgress(userId, source, new Map(Object.entries(counts)));
  } catch (error: any) {
    logger.warn('recordServerMetric failed', { userId, counts, error: error?.message });
  }
};

/** Per-user view of daily missions with stale (previous-day) progress zeroed. */
export const getDailyMissionsForUser = async (userId: number) => {
  const now = new Date();
  const today = utcDayStart(now);
  const [missions, userMissions] = await Promise.all([
    prisma.missions.findMany({ where: { ...liveMissionWhere(now), type: 'DAILY' }, orderBy: { id: 'asc' } }),
    prisma.userMissions.findMany({ where: { userId, mission: { type: 'DAILY' } } }),
  ]);
  return missions.map((m) => {
    const um = userMissions.find((u) => u.missionId === m.id);
    const current = um && um.periodStart && um.periodStart >= today;
    return {
      ...m,
      progress: current ? um!.progress : 0,
      completed: current ? !!um!.completedAt : false,
      completedAt: current ? um!.completedAt : null,
    };
  });
};
