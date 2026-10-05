import prisma from '../config/db';
import { addLedgerEntry } from './ledgerService';
import { sendToUser } from './notificationService';

export const LEVEL_REQUIREMENTS: Record<number, number> = {
  1: 0, 2: 100, 3: 300, 4: 600, 5: 1000,
  6: 1500, 7: 2100, 8: 2800, 9: 3600, 10: 4500,
};

export const addExp = async (userId: number, xpToAdd: number) => {
  if (!Number.isFinite(xpToAdd) || xpToAdd === 0) {
    const current = await prisma.user.findUnique({ where: { id: userId }, select: { xp: true, level: true } });
    if (!current) throw new Error('User not found');
    return { newXp: current.xp, newLevel: current.level, leveledUp: false };
  }

  // Atomic DB-level increment — avoids a lost-update race when addExp is
  // called concurrently for the same user (e.g. two reward claims landing
  // at once would otherwise both read the same starting xp and the second
  // write would silently overwrite the first).
  const updatedUser = await prisma.user.update({
    where: { id: userId },
    data: { xp: { increment: xpToAdd } },
  });

  const previousLevel = updatedUser.level;
  let newLevel = previousLevel;
  let nextLevelReq = LEVEL_REQUIREMENTS[newLevel + 1];
  while (nextLevelReq !== undefined && updatedUser.xp >= nextLevelReq) {
    newLevel++;
    nextLevelReq = LEVEL_REQUIREMENTS[newLevel + 1];
  }

  if (newLevel !== previousLevel) {
    await prisma.user.update({ where: { id: userId }, data: { level: newLevel } });
  }

  return { newXp: updatedUser.xp, newLevel, leveledUp: newLevel > previousLevel };
};

export const updateStreak = async (userId: number) => {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new Error('User not found');

  const now = new Date();
  const lastLogin = new Date(user.lastLogin);

  const todayStr = now.toISOString().split('T')[0];
  const lastLoginStr = lastLogin.toISOString().split('T')[0];

  // Already counted today. A brand-new user also has lastLogin = today (the
  // column defaults to signup time) but streak 0 — their first check-in
  // must count as day 1, not wait until tomorrow.
  if (todayStr === lastLoginStr && user.streak > 0) {
    return { newStreak: user.streak, broken: false };
  }

  const todayDate = new Date(todayStr as string);
  const lastLoginDate = new Date(lastLoginStr as string);
  const diffTime = todayDate.getTime() - lastLoginDate.getTime();
  const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

  let newStreak = user.streak;
  if (user.streak === 0) {
    newStreak = 1; // first check-in
  } else if (diffDays === 1) {
    newStreak++; // consecutive day
  } else if (diffDays > 1) {
    newStreak = 1; // broken streak
    // Don't await sendToUser here to prevent blocking, let it fail silently
    sendToUser(userId, 'Streak Broken! 😢', 'Your streak broke! Come back and restart.', 'STREAK').catch(() => {});
  } else {
    // Should never happen unless clock goes backwards
    return { newStreak: user.streak, broken: false };
  }

  // Conditional on the values read above, so two concurrent syncs on a new
  // day can't both increment.
  const updated = await prisma.user.updateMany({
    where: { id: userId, streak: user.streak, lastLogin: user.lastLogin },
    data: { streak: newStreak, lastLogin: now },
  });
  if (updated.count === 0) {
    const fresh = await prisma.user.findUnique({ where: { id: userId }, select: { streak: true } });
    return { newStreak: fresh?.streak ?? newStreak, broken: false };
  }

  // Streak milestone rewards with concurrency locks (idempotency keys)
  if (newStreak === 7) {
    const bonus7Config = await prisma.appConfig.findUnique({ where: { key: 'streak_bonus_7' } });
    const bonus = bonus7Config ? parseInt(bonus7Config.value) : 100;
    try {
      await addLedgerEntry(userId, bonus, 'STREAK_BONUS_7', 'system', `streak-7-${userId}-${todayStr}`);
      sendToUser(userId, '🔥 7-Day Streak!', `Amazing! You earned ${bonus} bonus coins!`, 'STREAK').catch(() => {});
    } catch (e: any) {
      if (e.code !== 'P2002') throw e; // ignore duplicate claim
    }
  }

  if (newStreak === 30) {
    const bonus30Config = await prisma.appConfig.findUnique({ where: { key: 'streak_bonus_30' } });
    const bonus = bonus30Config ? parseInt(bonus30Config.value) : 500;
    try {
      await addLedgerEntry(userId, bonus, 'STREAK_BONUS_30', 'system', `streak-30-${userId}-${todayStr}`);
      sendToUser(userId, '🏆 30-Day Streak!', `Incredible! You earned ${bonus} bonus coins and a special badge!`, 'STREAK').catch(() => {});
    } catch (e: any) {
      if (e.code !== 'P2002') throw e; // ignore duplicate claim
    }
  }

  return { newStreak, broken: user.streak > 0 && diffDays > 1 };
};
