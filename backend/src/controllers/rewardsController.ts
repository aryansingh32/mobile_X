import { Response } from 'express';
import crypto from 'crypto';
import https from 'https';
import prisma from '../config/db';
import { addLedgerEntry } from '../services/ledgerService';
import { addExp } from '../services/expService';
import { AuthRequest } from '../middlewares/authMiddleware';
import requestIp from 'request-ip';
import { sendServerError } from '../utils/errorResponse';
import { AD_UNIT_KEY_LOOKUP } from './configController';
import { logFraud } from '../services/fraudService';
import logger from '../utils/logger';
import { Prisma } from '@prisma/client';
import { recordServerMetric } from '../services/missionService';
import { issueSsvCustomData, isSsvToken, verifySsvCustomData } from '../services/ssvTokenService';

// REWARDED_GAME_CONTINUE: the "watch an ad to continue" offer after dying in a game.
export const SSV_AD_TYPES = ['REWARDED', 'REWARDED_INTERSTITIAL', 'REWARDED_DISCOVER', 'REWARDED_GAME_CONTINUE'];

// Caps reset at 00:00 UTC. The server used to use its own local midnight while
// the client and telemetry caps used UTC, so the three "days" disagreed.
const utcDayStart = (): Date => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  return d;
};

/**
 * Runs `fn` inside a transaction holding this user's row lock. Cap checks that
 * happen *before* the lock let parallel callbacks all read the same count and
 * all pass; doing the counts under the lock makes them serial.
 */
const withUserLock = async <T>(userId: number, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
  prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
    return fn(tx);
  });

const getConfigInt = async (key: string, fallback: number): Promise<number> => {
  const config = await prisma.appConfig.findUnique({ where: { key } });
  const parsed = config ? Number.parseInt(config.value, 10) : NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
};

/**
 * Has this *user* ever registered a rooted or emulated device?
 *
 * Deliberately keyed on userId alone. The previous check was
 * `if (deviceId) { ...findFirst({ userId, deviceIdHash: deviceId }) }` with
 * deviceId read straight from the request — so an attacker could either omit
 * the field entirely (skipping the guard via the `if`) or send a device ID
 * that has no fingerprint row, and the check passed either way. Since the
 * client controls that value, it cannot participate in the decision at all.
 *
 * Trade-off: a user who ever opened the app on an emulator stays blocked from
 * reward claims until an admin clears the fingerprint. That's the intended
 * direction to fail for a payout gate.
 */
// Devices scoring at or below this are treated as flagged. registerFingerprint
// computes a trustScore (emulator -80, rooted -50, missing/invalid Play
// Integrity -60 when required, ...) and persists it — but nothing ever read
// it back, so the whole score was decorative. Configurable so the threshold
// can be tightened once Play Integrity is actually minting tokens client-side.
const MIN_DEVICE_TRUST_SCORE = Number(process.env.MIN_DEVICE_TRUST_SCORE || 50);

export const findFlaggedDevice = async (userId: number) =>
  prisma.deviceFingerprint.findFirst({
    where: {
      userId,
      OR: [
        { isRooted: true },
        { isEmulator: true },
        { trustScore: { lt: MIN_DEVICE_TRUST_SCORE } },
      ],
    },
    select: { id: true, deviceIdHash: true, isRooted: true, isEmulator: true, trustScore: true },
  });

/**
 * Resolves the authoritative ad type for an SSV callback.
 *
 * `custom_data` is composed by the client at ad-request time, so the adType it
 * carries is attacker-chosen — a user could watch the cheapest ad and name the
 * highest-paying rule. Google, however, signs the entire callback query
 * string, including `ad_unit`: that is a statement from AdMob about which unit
 * actually served, and it cannot be forged.
 *
 * One ad unit can legitimately back several ad types (REWARDED and
 * REWARDED_CARD share a unit, for instance). So: accept the claimed type only
 * if it is one of the types configured against the signed ad unit, and
 * otherwise fall back to the lowest-paying candidate. That makes escalation
 * impossible while still paying the correct rate for the inventory that ran.
 */
/** "ca-app-pub-123/456" and "456" both → "456". */
export const adUnitNumber = (unit: string): string => {
  const trimmed = unit.trim();
  return trimmed.slice(trimmed.lastIndexOf('/') + 1);
};

const resolveAdTypeFromAdUnit = async (
  adUnitId: string | null,
  claimedAdType: string,
  userId: number,
): Promise<string> => {
  if (!adUnitId) {
    // AdMob always sends ad_unit; its absence means a callback shape we don't
    // recognise rather than anything the client chose (they cannot edit signed
    // params). Fall back to the claim, but make it visible.
    logger.warn('SSV callback had no ad_unit; falling back to client-claimed adType', { claimedAdType, userId });
    return claimedAdType;
  }

  const configKeys = [...new Set(Object.values(AD_UNIT_KEY_LOOKUP))];
  const configs = await prisma.appConfig.findMany({ where: { key: { in: configKeys } } });
  // Every config key holding this unit, not just one: several keys can point at
  // the same AdMob unit, and a value->key Map silently kept an arbitrary one.
  // Google sends only the unit number ("2747237135"), while config stores the
  // full ID ("ca-app-pub-123/2747237135"), so compare the unit numbers.
  const signedUnit = adUnitNumber(adUnitId);
  const matchedKeys = new Set(configs.filter((c) => adUnitNumber(c.value) === signedUnit).map((c) => c.key));

  if (matchedKeys.size === 0) {
    logger.warn('SSV ad_unit did not match any configured ad unit', { adUnitId, claimedAdType, userId });
    return claimedAdType;
  }

  const candidates = Object.entries(AD_UNIT_KEY_LOOKUP)
    .filter(([, configKey]) => matchedKeys.has(configKey))
    .map(([adType]) => adType);

  const candidateRules = await prisma.adRewardRule.findMany({
    where: { adType: { in: candidates } },
    orderBy: { coinsAwarded: 'asc' },
  });
  const payouts = new Set(candidateRules.map((r) => r.coinsAwarded));

  // Unambiguous: the claimed type is one this unit serves, and every type the
  // unit could be paying out the same amount, so the claim can't be inflated.
  if (candidates.includes(claimedAdType) && payouts.size <= 1) return claimedAdType;

  // Ambiguous (a shared unit backing types that pay differently) or a claim
  // the unit can't serve: pay the lowest candidate. Giving each reward type its
  // own AdMob unit removes this fallback entirely.
  const safest = candidateRules[0]?.adType ?? candidates[0] ?? claimedAdType;
  if (safest !== claimedAdType) {
    logger.warn('SSV ad unit is shared by reward types with different payouts; paying lowest', {
      adUnitId, claimedAdType, resolvedAdType: safest, candidates,
    });
    if (!candidates.includes(claimedAdType)) {
      await logFraud(userId, 'SSV_AD_TYPE_MISMATCH', 'HIGH', {
        claimedAdType, adUnitId, resolvedAdType: safest, candidates,
      }).catch(() => undefined);
    }
  }
  return safest;
};

// Google's published SSV verifier keys:
// https://developers.google.com/admob/android/ssv#fetch_public_keys
// (The old ".../reward/verifier/keys.json" path is a 404, so no callback could
// ever be verified.)
export const ADMOB_SSV_KEYS_URL = 'https://www.gstatic.com/admob/reward/verifier-keys.json';

/**
 * Verifies an AdMob SSV callback's ECDSA-SHA256 signature. `rawQuery` is the
 * query string exactly as received; Google signs everything before
 * `&signature=` (signature and key_id are always the last two parameters).
 */
export const verifySsvSignature = (rawQuery: string, signature: string, pem: string): boolean => {
  const signedIdx = rawQuery.indexOf('&signature=');
  if (signedIdx <= 0) return false;
  const verify = crypto.createVerify('SHA256');
  verify.update(rawQuery.slice(0, signedIdx));
  const base64Signature = signature.replace(/-/g, '+').replace(/_/g, '/');
  try {
    return verify.verify(pem, base64Signature, 'base64');
  } catch {
    return false;
  }
};

const fetchGoogleKeys = (): Promise<any> => {
  return new Promise((resolve, reject) => {
    const req = https.get(ADMOB_SSV_KEYS_URL, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`AdMob verifier keys request failed with HTTP ${res.statusCode}`));
        return;
      }
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.setTimeout(5000, () => req.destroy(new Error('AdMob verifier keys request timed out')));
    req.on('error', reject);
  });
};

let cachedKeys: any = null;
let keysFetchTime = 0;

const getGoogleKeys = async (forceRefresh = false) => {
  const age = Date.now() - keysFetchTime;
  // A forced refresh is rate-limited so bogus key_ids can't make us hammer gstatic.
  if (cachedKeys && (forceRefresh ? age < 60 * 1000 : age < 24 * 60 * 60 * 1000)) {
    return cachedKeys;
  }
  cachedKeys = await fetchGoogleKeys();
  keysFetchTime = Date.now();
  return cachedKeys;
};

export const handleAdMobSSV = async (req: any, res: Response): Promise<void> => {
  try {
    const urlStr = req.url; // e.g. /ssv?ad_network=...&signature=...&key_id=...
    if (!urlStr.includes('signature=') || !urlStr.includes('key_id=')) {
      res.status(400).send('Missing signature or key_id');
      return;
    }

    const url = new URL(req.url, `https://${req.headers.host || 'localhost'}`);
    const signature = url.searchParams.get('signature');
    const keyId = url.searchParams.get('key_id');
    const customData = url.searchParams.get('custom_data'); // format: userId:deviceId:adType
    const transactionId = url.searchParams.get('transaction_id');

    if (!signature || !keyId || !transactionId || !customData) {
      res.status(400).send('Missing parameters');
      return;
    }

    let keys = await getGoogleKeys();
    let keyConfig = keys.keys.find((k: any) => String(k.keyId) === String(keyId));
    if (!keyConfig) {
      // Google rotates verifier keys; a cache up to 24h old may predate this one.
      keys = await getGoogleKeys(true);
      keyConfig = keys.keys.find((k: any) => String(k.keyId) === String(keyId));
    }
    if (!keyConfig) {
      res.status(400).send('Unknown key_id');
      return;
    }

    if (!verifySsvSignature(urlStr.slice(urlStr.indexOf('?') + 1), signature, keyConfig.pem)) {
      res.status(400).send('Invalid signature');
      return;
    }

    // Trusted claims come only from a server-signed token. A bare
    // `userId:deviceId:adType` string is client-composed and forgeable, so it
    // is accepted only while ALLOW_LEGACY_SSV_CUSTOM_DATA=true (rollout aid).
    let uid: number;
    let adType: string | undefined;
    let dStr: string | undefined;
    if (isSsvToken(customData)) {
      const claims = verifySsvCustomData(customData);
      if (!claims) {
        res.status(400).send('Invalid or expired custom_data');
        return;
      }
      uid = claims.userId;
      adType = claims.adType;
      dStr = claims.deviceId;
    } else if (process.env.ALLOW_LEGACY_SSV_CUSTOM_DATA === 'true') {
      const [uStr, legacyDevice, legacyAdType] = customData.split(':');
      uid = Number(uStr);
      adType = legacyAdType;
      dStr = legacyDevice;
      logger.warn('SSV callback used legacy client-composed custom_data', { uid, adType });
    } else {
      res.status(400).send('Unsigned custom_data not accepted');
      return;
    }
    if (!Number.isInteger(uid) || uid <= 0) {
      res.status(400).send('Invalid custom_data user id');
      return;
    }

    const rewardUser = await prisma.user.findUnique({
      where: { id: uid },
      select: { id: true, banned: true },
    });
    if (!rewardUser) {
      res.status(400).send('Unknown user');
      return;
    }
    if (rewardUser.banned) {
      // The client-claim path refuses banned users via authMiddleware; the SSV
      // path had no equivalent check at all.
      res.status(200).send('OK (Reward blocked: banned user)');
      return;
    }

    // Derived from Google's signed ad_unit, not from client-supplied
    // custom_data — see resolveAdTypeFromAdUnit.
    const adUnitId = url.searchParams.get('ad_unit');
    const type = await resolveAdTypeFromAdUnit(adUnitId, adType || 'REWARDED', uid);

    const rule = await prisma.adRewardRule.findUnique({ where: { adType: type } });
    if (!rule || !rule.enabled) {
        res.status(400).send('Reward disabled');
        return;
    }

    // Device gate first — it needs no lock.
    // Parity with claimAdReward: a flagged device must not mint coins just
    // because this ad type goes through SSV. Log, skip, and still ack 200 —
    // this is our fraud gate, not a signal that Google's callback failed.
    const flaggedDevice = await findFlaggedDevice(uid);
    if (flaggedDevice) {
      await logFraud(uid, 'FLAGGED_DEVICE_REWARD_CLAIM', 'HIGH', {
        deviceIdHash: flaggedDevice.deviceIdHash,
        isRooted: flaggedDevice.isRooted,
        isEmulator: flaggedDevice.isEmulator,
        trustScore: flaggedDevice.trustScore,
        path: 'admob-ssv',
        adType: type,
      }).catch(() => undefined);
      res.status(200).send('OK (Reward blocked: flagged device)');
      return;
    }

    const policy = await prisma.dailyCapPolicy.findUnique({ where: { tier: 'DEFAULT' } });
    const todayStart = utcDayStart();
    const deviceForLedger = dStr === 'null' ? undefined : dStr;

    // Cap checks and the ledger write share one lock-holding transaction so
    // concurrent callbacks for the same user are serialized.
    let outcome: string;
    try {
      outcome = await withUserLock(uid, async (tx) => {
        const [globalAdCount, typeAdCount, globalCoinsCount] = await Promise.all([
          tx.coinLedger.count({
            where: { userId: uid, source: { in: SSV_AD_TYPES }, timestamp: { gte: todayStart } },
          }),
          tx.coinLedger.count({
            where: { userId: uid, source: rule.adType, timestamp: { gte: todayStart } },
          }),
          tx.coinLedger.aggregate({
            where: { userId: uid, amount: { gt: 0 }, timestamp: { gte: todayStart } },
            _sum: { amount: true },
          }),
        ]);

        if (policy && globalAdCount >= policy.maxAdsPerDay) return 'OK (Global daily ad limit reached)';
        if (typeAdCount >= rule.dailyCapForType) return 'OK (Daily limit reached for this ad type)';
        const earnedToday = globalCoinsCount._sum.amount || 0;
        if (policy && earnedToday + rule.coinsAwarded > policy.maxCoinsPerDay) {
          return 'OK (Global daily coin limit reached)';
        }

        // A rule can be configured with 0 coins (non-monetary perk);
        // addLedgerEntry rejects zero amounts by design, so skip the write.
        if (rule.coinsAwarded !== 0) {
          await addLedgerEntry(uid, rule.coinsAwarded, rule.adType, 'admob-ssv', transactionId, deviceForLedger, tx);
          await tx.user.update({
            where: { id: uid },
            data: { totalCoinsEarned: { increment: rule.coinsAwarded } },
          });
        }
        return 'OK';
      });
    } catch (e: any) {
      if (e.code === 'P2002') {
        // Google retried a callback we already honoured.
        res.status(200).send('OK');
        return;
      }
      throw e;
    }

    if (outcome === 'OK') {
      // Ad missions advance from this verified credit, never from client
      // telemetry (see SERVER_TRACKED_EVENTS in routes/telemetry.ts).
      const metrics: Record<string, number> = { AD_WATCHED: 1 };
      if (rule.adType === 'REWARDED_DISCOVER') metrics.ADS_WATCHED_DISCOVER = 1;
      if (rule.adType === 'REWARDED_INTERSTITIAL') metrics.ADS_WATCHED_SHORTS = 1;
      await recordServerMetric(uid, metrics);
    }

    if (outcome === 'OK' && rule.coinsAwarded !== 0) {
      const xpRatio = Math.max(1, await getConfigInt('xp_per_coin_ratio', 2));
      const xpGained = Math.floor(rule.coinsAwarded / xpRatio);
      if (xpGained > 0) {
        await addExp(uid, xpGained).catch(() => undefined);
      }
    }

    res.status(200).send(outcome);
  } catch (error: any) {
    logger.error('SSV callback failed', { error: error?.message });
    res.status(500).send('Internal Server Error');
  }
};

export const claimAdReward = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const userId = req.user.id;
    const { adType, adSessionId, deviceId } = req.body;

    if (!adType || !adSessionId) {
      res.status(400).json({ error: 'adType and adSessionId are required' });
      return;
    }

    // 1. Fetch Ad Reward Rule & Daily Cap Policy
    const [rule, policy] = await Promise.all([
      prisma.adRewardRule.findUnique({ where: { adType } }),
      prisma.dailyCapPolicy.findUnique({ where: { tier: 'DEFAULT' } }),
    ]);

    if (!rule) {
      // This usually means the seed script hasn't been run yet.
      // Run: npm run seed:ad-config in the backend to create all required rules.
      res.status(400).json({ error: `No reward rule configured for ad type '${adType}'. Run the ad config seed script.` });
      return;
    }

    if (!rule.enabled) {
      res.status(400).json({ error: 'Ad reward is disabled for this format' });
      return;
    }

    if (!policy) {
      res.status(500).json({ error: 'Missing daily cap policy. Run the ad config seed script.' });
      return;
    }

    // Block client claims for SSV-enabled ad types
    if (SSV_AD_TYPES.includes(adType)) {
       res.status(403).json({ error: 'This ad type uses Server-Side Verification. Client claims are disabled.' });
       return;
    }

    // Checked against the user, not the client-supplied deviceId — omitting
    // that field used to skip this guard entirely.
    const flaggedDevice = await findFlaggedDevice(userId);
    if (flaggedDevice) {
      await logFraud(userId, 'FLAGGED_DEVICE_REWARD_CLAIM', 'HIGH', {
        deviceIdHash: flaggedDevice.deviceIdHash,
        isRooted: flaggedDevice.isRooted,
        isEmulator: flaggedDevice.isEmulator,
        trustScore: flaggedDevice.trustScore,
        path: 'client-claim',
        adType,
      }).catch(() => undefined);
      res.status(403).json({ error: 'Reward claims are blocked on this device' });
      return;
    }

    const coinsEarned = rule.coinsAwarded;
    const source = rule.adType;
    const clientIp = requestIp.getClientIp(req) || 'unknown';
    // Client adSessionId is hashed and used verbatim so retries deduplicate.
    const finalAdSessionId = crypto.createHash('sha256').update(String(adSessionId)).digest('hex');
    const todayStart = utcDayStart();

    type ClaimRejection = { status: number; error: string; fraud?: Record<string, unknown> };

    // Caps, cooldowns and the ledger write run under the user's row lock so
    // parallel claims can't all read the same pre-claim counts and pass.
    let rejection: ClaimRejection | null = null;
    try {
      rejection = await withUserLock(userId, async (tx): Promise<ClaimRejection | null> => {
        const [globalAdCount, typeAdCount, globalCoinsCount] = await Promise.all([
          tx.coinLedger.count({
            where: { userId, source: { in: SSV_AD_TYPES }, timestamp: { gte: todayStart } },
          }),
          tx.coinLedger.count({
            where: { userId, source: rule.adType, timestamp: { gte: todayStart } },
          }),
          tx.coinLedger.aggregate({
            where: { userId, amount: { gt: 0 }, timestamp: { gte: todayStart } },
            _sum: { amount: true },
          }),
        ]);

        if (globalAdCount >= policy.maxAdsPerDay) return { status: 429, error: 'Global daily ad limit reached' };
        if (typeAdCount >= rule.dailyCapForType) return { status: 429, error: `Daily limit reached for ${adType}` };
        const earnedToday = globalCoinsCount._sum.amount || 0;
        if (earnedToday + rule.coinsAwarded > policy.maxCoinsPerDay) {
          return { status: 429, error: 'Global daily coin limit reached' };
        }

        const lastAdAny = await tx.coinLedger.findFirst({
          where: { userId, source: { in: SSV_AD_TYPES } },
          orderBy: { timestamp: 'desc' },
          select: { timestamp: true, source: true },
        });
        if (lastAdAny) {
          const secondsSinceLastAny = (Date.now() - lastAdAny.timestamp.getTime()) / 1000;
          if (secondsSinceLastAny < policy.minCooldownSeconds) {
            return {
              status: 429, error: 'Too soon since last ad',
              fraud: { adType, secondsSinceLastAny, cooldownSeconds: policy.minCooldownSeconds, type: 'global' },
            };
          }
          if (lastAdAny.source === rule.adType && secondsSinceLastAny < rule.cooldownSeconds) {
            return {
              status: 429, error: 'Too soon since last ad of this type',
              fraud: { adType, secondsSinceLastAny, cooldownSeconds: rule.cooldownSeconds, type: 'specific' },
            };
          }
        }

        await addLedgerEntry(userId, coinsEarned, source, clientIp, finalAdSessionId, deviceId, tx);
        return null;
      });
    } catch (e: any) {
      if (e.code === 'P2002') {
        res.json({ message: 'Already claimed', coinsEarned: 0 });
        return;
      }
      throw e;
    }

    if (!rejection) await recordServerMetric(userId, { AD_WATCHED: 1 });

    if (rejection) {
      if (rejection.fraud) {
        await prisma.fraudIncident.create({
          data: { userId, reason: 'AD_REWARD_TOO_FAST', severity: 'MEDIUM', metadata: JSON.stringify(rejection.fraud) },
        }).catch(() => undefined);
      }
      res.status(rejection.status).json({ error: rejection.error });
      return;
    }

    const xpRatio = Math.max(1, await getConfigInt('xp_per_coin_ratio', 2));
    const xpGained = Math.floor(coinsEarned / xpRatio);
    if (xpGained > 0) {
      await addExp(userId, xpGained);
    }
    await prisma.user.update({
      where: { id: userId },
      data: { totalCoinsEarned: { increment: coinsEarned } },
    }).catch(() => undefined);

    res.json({ message: 'Ad reward claimed', coinsEarned, xpGained });
  } catch (error: any) {
    sendServerError(res, error);
  }
};


/**
 * POST /api/rewards/ssv-token — mints the server-signed custom_data the app
 * attaches to a rewarded ad request. See services/ssvTokenService.ts.
 */
export const issueSsvToken = async (req: AuthRequest, res: Response): Promise<void> => {
  try {
    const { adType, deviceId } = req.body ?? {};
    if (typeof adType !== 'string' || !SSV_AD_TYPES.includes(adType)) {
      res.status(400).json({ error: 'Unsupported adType' });
      return;
    }
    const rule = await prisma.adRewardRule.findUnique({ where: { adType } });
    if (!rule || !rule.enabled) {
      res.status(400).json({ error: 'Reward disabled' });
      return;
    }
    res.json({ customData: issueSsvCustomData(req.user.id, adType, deviceId) });
  } catch (error: any) {
    sendServerError(res, error);
  }
};
