import { Prisma } from '@prisma/client';
import { addLedgerEntry } from './ledgerService';

const DEFAULT_TIER_PERCENT: Record<number, number> = { 1: 10, 2: 15, 3: 20 };

/**
 * Commission paid to whoever referred `userId` when one of their withdrawals
 * is finalized. Single implementation for both finalization paths (instant
 * voucher issue in walletController, admin approval in adminController) —
 * they used to compute it separately, one from config and one hard-coded.
 *
 * Percent per tier comes from AppConfig `referral_percent_tier_<n>`, falling
 * back to the older single `referral_percent` key for tier 1, then defaults.
 * Idempotent per withdrawal via the `withdrawal:<id>` ledger key.
 */
export const payReferralCommission = async (
  tx: Prisma.TransactionClient,
  withdrawalId: number,
  userId: number,
  amountCoins: number,
): Promise<number> => {
  const referral = await tx.referral.findFirst({ where: { referredId: userId } });
  if (!referral) return 0;

  const tier = referral.tier || 1;
  const rows = await tx.appConfig.findMany({
    where: { key: { in: [`referral_percent_tier_${tier}`, 'referral_percent'] } },
  });
  const byKey = new Map(rows.map((r) => [r.key, Number.parseFloat(r.value)]));
  let percent = byKey.get(`referral_percent_tier_${tier}`);
  if (!Number.isFinite(percent) && tier === 1) percent = byKey.get('referral_percent');
  if (!Number.isFinite(percent)) percent = DEFAULT_TIER_PERCENT[tier] ?? DEFAULT_TIER_PERCENT[1]!;
  percent = Math.min(Math.max(percent!, 0), 100);

  const bonus = Math.floor((amountCoins * percent) / 100);
  if (bonus <= 0) return 0;

  await addLedgerEntry(referral.referrerId, bonus, `REFERRAL_TIER_${tier}_BONUS`, 'system', `withdrawal:${withdrawalId}`, undefined, tx);
  return bonus;
};
