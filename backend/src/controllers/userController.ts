import { Request, Response } from 'express';
import prisma from '../config/db';
import { updateStreak } from '../services/expService';
import { findFlaggedDevice } from './rewardsController';
import { redisConnection } from '../services/queueService';
import { getDailyMissionsForUser, utcDayStart } from '../services/missionService';
import { addLedgerEntry, getBalance } from '../services/ledgerService';
import requestIp from 'request-ip';
import { sendServerError } from '../utils/errorResponse';

const getConfigValue = async (key: string, fallback: string): Promise<string> => {
  const config = await prisma.appConfig.findUnique({ where: { key } });
  return config?.value ?? fallback;
};

const getConfigInt = async (key: string, fallback: number): Promise<number> => {
  const parsed = Number.parseInt(await getConfigValue(key, String(fallback)), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const getConfigFloat = async (key: string, fallback: number): Promise<number> => {
  const parsed = Number.parseFloat(await getConfigValue(key, String(fallback)));
  return Number.isFinite(parsed) ? parsed : fallback;
};

const isSameDay = (a?: Date | null, b = new Date()): boolean => {
  if (!a) return false;
  return a.toISOString().slice(0, 10) === b.toISOString().slice(0, 10);
};

// Fields the app may see about its own account. getProfile used to spread the
// whole User row, which handed the client its own shadowBanned flag (defeating
// the shadow ban), riskScore/trustScore, googleId and fcmToken.
const PROFILE_FIELDS = {
  id: true, name: true, email: true, role: true,
  xp: true, level: true, streak: true, lastLogin: true, createdAt: true,
  referralCode: true, lastDailyBonus: true, streakFreezes: true, totalCoinsEarned: true,
  lifetimeScreentimeMin: true, lifetimeNewsReads: true, lifetimeAdsWatched: true,
  lifetimeShortsWatched: true, lifetimeGamesPlayed: true, lifetimeOfferwallTasks: true,
} as const;

// Ledger sources written for SSV-credited ads (the AdRewardRule adType).
const AD_REWARD_SOURCES = ['REWARDED', 'REWARDED_INTERSTITIAL', 'REWARDED_DISCOVER', 'REWARDED_GAME_CONTINUE'];

export const getProfile = async (req: any, res: Response) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: {
        ...PROFILE_FIELDS,
        userBadges: { include: { badge: true } },
      },
    });

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    // UTC, matching the reward caps and the client's own day boundary.
    const todayStart = utcDayStart();

    const [
      balance,
      dailyAdsUsed,
      todayCoinsAggregate,
      capPolicy,
      flaggedDevice,
      rewardRules,
      legacyDailyAdCap,
      coinToInrRate,
      minWithdrawalCoins,
      dailyBonusCoins,
    ] = await Promise.all([
      getBalance(user.id),
      prisma.coinLedger.count({
        where: {
          userId: user.id,
          // Was AD_REWARDED/... — sources nothing writes — so this was always 0
          // and the app reset its local daily-ad counter to 0 on every load.
          source: { in: AD_REWARD_SOURCES },
          timestamp: { gte: todayStart },
        },
      }),
      prisma.coinLedger.aggregate({
        where: { userId: user.id, amount: { gt: 0 }, timestamp: { gte: todayStart } },
        _sum: { amount: true },
      }),
      prisma.dailyCapPolicy.findUnique({ where: { tier: 'DEFAULT' } }),
      findFlaggedDevice(req.user.id),
      prisma.adRewardRule.findMany({ where: { adType: { in: AD_REWARD_SOURCES } } }),
      getConfigInt('daily_ad_cap', 20),
      getConfigFloat('coin_to_inr_rate', 0.10),
      getConfigInt('min_withdrawal_coins', 500),
      getConfigInt('daily_bonus_coins', 20),
    ]);

    // One source of truth with what the server enforces: the admin-managed
    // DailyCapPolicy / AdRewardRule tables, not separate AppConfig keys that
    // could silently disagree with the real payout.
    const dailyAdCap = capPolicy?.maxAdsPerDay ?? legacyDailyAdCap;
    const coinsFor = (adType: string, fallback: number) =>
      rewardRules.find((r) => r.adType === adType && r.enabled)?.coinsAwarded ?? fallback;

    const bonusClaimedToday = isSameDay(user.lastDailyBonus);

    res.json({
      data: {
        ...user,
        coins: balance,
        dailyAdsUsed,
        // Rewards are silently skipped server-side for flagged devices (SSV
        // still acks Google with 200); the app needs this to explain why coins
        // it showed optimistically never arrive.
        rewardsBlocked: !!flaggedDevice,
        dailyAdCap,
        dailyAdRemaining: Math.max(0, dailyAdCap - dailyAdsUsed),
        todayCoinsEarned: todayCoinsAggregate._sum.amount || 0,
        // The Home "streak" check-in and the daily bonus are the same daily
        // claim; this used to look for a DAILY_LOGIN ledger row nothing writes.
        streakClaimedToday: bonusClaimedToday,
        dailyBonusAvailable: !bonusClaimedToday,
        coinToInrRate,
        minWithdrawalCoins,
        config: {
          daily_ad_cap: dailyAdCap,
          coin_to_inr_rate: coinToInrRate,
          min_withdrawal_coins: minWithdrawalCoins,
          ad_rewarded_coins: coinsFor('REWARDED', 100),
          ad_rewarded_interstitial_coins: coinsFor('REWARDED_INTERSTITIAL', 50),
          ad_rewarded_discover_coins: coinsFor('REWARDED_DISCOVER', 50),
          ad_rewarded_game_continue_coins: coinsFor('REWARDED_GAME_CONTINUE', 0),
          daily_bonus_coins: dailyBonusCoins,
        },
      },
    });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const claimDailyBonus = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user.id;
    const now = new Date();
    const dateKey = now.toISOString().slice(0, 10);
    const coinsEarned = await getConfigInt('daily_bonus_coins', 20);
    const clientIp = requestIp.getClientIp(req) || 'unknown';

    // Ledger write and lastDailyBonus update in one transaction: previously a
    // failure between the two left the coins paid but the bonus still showing
    // as available. The per-day idempotency key is what stops double claims.
    try {
      await prisma.$transaction(async (tx) => {
        if (coinsEarned > 0) {
          await addLedgerEntry(userId, coinsEarned, 'DAILY_BONUS', clientIp, dateKey, undefined, tx);
        }
        await tx.user.update({
          where: { id: userId },
          data: { lastDailyBonus: now, totalCoinsEarned: { increment: Math.max(0, coinsEarned) } },
        });
      });
    } catch (error: any) {
      if (error.code === 'P2002') {
        res.json({ claimed: false, message: 'Already claimed today' });
        return;
      }
      throw error;
    }

    const tomorrow = utcDayStart(new Date(now.getTime() + 24 * 60 * 60 * 1000));
    res.json({ claimed: true, coinsEarned, nextBonus: tomorrow.toISOString() });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const claimDailyMissions = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user.id;
    // Only today's state of live missions counts — an inactive mission, or one
    // completed on a previous day, used to decide this.
    const missions = await getDailyMissionsForUser(userId);
    const allCompleted = missions.length > 0 && missions.every((m) => m.completed);

    if (!allCompleted) {
      res.json({ claimed: false, message: 'Not all missions are completed' });
      return;
    }

    const bonus = await getConfigInt('daily_mission_bonus_coins', 100);
    if (bonus <= 0) {
      res.json({ claimed: false, message: 'No bonus configured' });
      return;
    }
    const dateKey = 'mission-' + new Date().toISOString().slice(0, 10);
    const clientIp = requestIp.getClientIp(req) || 'unknown';

    // Independent of the daily login bonus: both used to share
    // lastDailyBonus, so claiming either one blocked the other for the day.
    // The per-day idempotency key is the double-claim guard.
    try {
      await prisma.$transaction(async (tx) => {
        await addLedgerEntry(userId, bonus, 'DAILY_MISSION_BONUS', clientIp, dateKey, undefined, tx);
        await tx.user.update({ where: { id: userId }, data: { totalCoinsEarned: { increment: bonus } } });
      });
    } catch (error: any) {
      if (error.code === 'P2002') {
        res.json({ claimed: false, message: 'Already claimed today' });
        return;
      }
      throw error;
    }

    res.json({ claimed: true, coinsEarned: bonus });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const syncStreak = async (req: any, res: Response) => {
  try {
    const result = await updateStreak(req.user.id);
    res.json({ data: result });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const getTransactions = async (req: any, res: Response) => {
  try {
    const ledgerEntries = await prisma.coinLedger.findMany({
      where: { userId: req.user.id },
      orderBy: { timestamp: 'desc' },
      take: 50,
    });
    res.json({ data: ledgerEntries });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const trackActivity = async (req: any, res: Response): Promise<void> => {
  try {
    const { currentScreen, country, acquisitionSource } = req.body;
    if (currentScreen && String(currentScreen).length > 80) {
      res.status(400).json({ error: 'currentScreen is too long' });
      return;
    }

    // At most one DB write per user per minute for the heartbeat. Every active
    // user sends one every 30-60s; unthrottled that is hundreds of User-row
    // writes per second at launch scale for a "last seen" timestamp. A
    // screen change still writes (it's what the admin Live view shows).
    try {
      const fresh = await redisConnection.set(`activity:${req.user.id}:${currentScreen ?? ''}`, '1', 'EX', 60, 'NX');
      if (fresh === null && country === undefined && acquisitionSource === undefined) {
        res.json({ data: { id: req.user.id, throttled: true } });
        return;
      }
    } catch {
      // Redis down: fall through and write — correctness over load.
    }

    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: {
        lastActiveAt: new Date(),
        ...(currentScreen !== undefined && { currentScreen: String(currentScreen) }),
        ...(country !== undefined && { country: String(country).slice(0, 80) }),
        ...(acquisitionSource !== undefined && { acquisitionSource: String(acquisitionSource).slice(0, 120) }),
      },
      select: { id: true, currentScreen: true, lastActiveAt: true },
    });

    res.json({ data: updated });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const getNotifications = async (req: any, res: Response) => {
  try {
    const notifications = await prisma.notification.findMany({
      where: { userId: req.user.id },
      orderBy: { sentAt: 'desc' },
      take: 50,
    });
    res.json({ data: notifications });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const markNotificationRead = async (req: any, res: Response): Promise<void> => {
  try {
    const id = parseInt(req.params.notificationId as string);
    const result = await prisma.notification.updateMany({
      where: { id, userId: req.user.id },
      data: { read: true },
    });
    if (result.count === 0) {
      res.status(404).json({ error: 'Notification not found' });
      return;
    }
    res.json({ message: 'Notification marked as read' });
  } catch (error: any) {
    sendServerError(res, error);
  }
};

export const deleteAccount = async (req: any, res: Response): Promise<void> => {
  try {
    if (req.body.confirmation !== 'DELETE') {
      res.status(400).json({ error: 'Account deletion confirmation is required' });
      return;
    }
    const pendingWithdrawal = await prisma.withdrawal.findFirst({
      where: { userId: req.user.id, status: 'PENDING' },
      select: { id: true },
    });
    if (pendingWithdrawal) {
      res.status(409).json({ error: 'Resolve or cancel your pending withdrawal before deleting your account' });
      return;
    }

    const deletedIdentity = `deleted-${req.user.id}-${Date.now()}`;
    await prisma.$transaction([
      prisma.deviceFingerprint.deleteMany({ where: { userId: req.user.id } }),
      prisma.aBTestAllocation.deleteMany({ where: { userId: req.user.id } }),
      prisma.notification.deleteMany({ where: { userId: req.user.id } }),
      prisma.rewardSuggestion.deleteMany({ where: { userId: req.user.id } }),
      prisma.user.update({
        where: { id: req.user.id },
        data: {
          googleId: null,
          email: `${deletedIdentity}@deleted.invalid`,
          name: 'Deleted User',
          referralCode: null,
          fcmToken: null,
          country: null,
          acquisitionSource: null,
          currentScreen: null,
          banned: true,
        },
      }),
    ]);
    res.json({ message: 'Account deleted and personal data removed' });
  } catch (error: any) {
    sendServerError(res, error);
  }
};
