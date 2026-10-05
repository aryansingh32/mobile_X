import { Request, Response } from 'express';
import crypto from 'crypto';
import prisma from '../config/db';
import requestIp from 'request-ip';
import { logFraud } from '../services/fraudService';
import { sendServerError } from '../utils/errorResponse';
import { google } from 'googleapis';
import logger from '../utils/logger';

const getPlayIntegrityClient = async () => {
  const auth = new google.auth.GoogleAuth({
    scopes: ['https://www.googleapis.com/auth/playintegrity'],
  });
  return google.playintegrity({ version: 'v1', auth });
};

export const registerFingerprint = async (req: any, res: Response): Promise<void> => {
  try {
    const userId = req.user.id;
    const clientIp = requestIp.getClientIp(req) || 'unknown';
    
    const {
      deviceModel,
      manufacturer,
      osVersion,
      isRooted,
      isEmulator,
      timezone,
      locale,
      hardwareId,
      playIntegrityToken,
      aaid,
      gsfId,
      // Integrity probes from jail-monkey (see reel-flow's deviceSafety.ts).
      isHooked,
      isDebugged,
      canMockLocation,
      adbEnabled,
    } = req.body;

    // Without a real device id every such client hashes to the same
    // "undefined-<model>-<maker>" value and pools into one fake "device".
    if (typeof hardwareId !== 'string' || hardwareId.length < 4 || hardwareId.length > 200) {
      res.status(400).json({ error: 'hardwareId is required' });
      return;
    }

    // Create a deterministic hash of the device hardware to track clones
    const deviceHash = crypto.createHash('sha256')
      .update(`${hardwareId}-${deviceModel}-${manufacturer}`)
      .digest('hex');

    let deviceTrustScore = 100;

    // `isRooted` is only meaningful when the client actually performed a root
    // check. It used to be coerced with `!!isRooted`, so a client that sent
    // nothing — which is exactly what the app does now, having no root
    // detection available — was recorded as "not rooted": an unearned clean
    // bill of health. Unknown is not the same as clean, so price it in.
    const rootStatusKnown = typeof isRooted === 'boolean';
    const rooted = rootStatusKnown && isRooted;

    if (isEmulator) deviceTrustScore -= 80;
    // gsfId is not collected by the app at all (always "unknown"), so it used
    // to cost every honest device 20 points; only a missing Android ID counts.
    void gsfId;
    if (!aaid || aaid === 'unknown') deviceTrustScore -= 20;
    if (rooted) deviceTrustScore -= 50;
    if (!rootStatusKnown) deviceTrustScore -= 10;

    // A detected hooking framework (Frida/Xposed/Substrate) is the strongest
    // client-side signal available that the app binary is being manipulated
    // at runtime — which is precisely how reward logic gets patched. Weighted
    // heavily enough to drop a device below MIN_DEVICE_TRUST_SCORE on its own.
    if (isHooked === true) deviceTrustScore -= 70;
    if (isDebugged === true) deviceTrustScore -= 30;
    if (canMockLocation === true) deviceTrustScore -= 10;
    if (adbEnabled === true) deviceTrustScore -= 10;

    // Play Integrity is the only signal here the client cannot simply lie
    // about — isRooted/isEmulator/hardwareId are all self-reported and a
    // patched build sends whatever it likes. Set PLAY_INTEGRITY_REQUIRED=true
    // once the client actually mints tokens (reel-flow/src/api/user.ts
    // currently hardcodes an empty string) so that a *missing* or
    // *unverifiable* token is penalised instead of silently skipped, which is
    // what let a modded client opt out of attestation entirely.
    const integrityRequired = process.env.PLAY_INTEGRITY_REQUIRED === 'true';
    const integrityConfigured = Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS);

    if (integrityRequired && !playIntegrityToken) {
      deviceTrustScore -= 60;
      logger.warn('Play Integrity token missing while required', { userId });
    }

    if (playIntegrityToken && integrityConfigured) {
      try {
        const playIntegrity = await getPlayIntegrityClient();
        const response = await playIntegrity.v1.decodeIntegrityToken({
          // Must match app.json's android.package exactly or Play Integrity
          // rejects the token — the old default ('com.reelflow.app') was not
          // this app's package, so an unset env var meant silent failure.
          packageName: process.env.ANDROID_PACKAGE_NAME || 'com.ascend.reelsapp',
          requestBody: {
            integrityToken: playIntegrityToken,
          },
        });

        const payload = response.data.tokenPayloadExternal;
        
        const appVerdict = payload?.appIntegrity?.appRecognitionVerdict;
        if (appVerdict !== 'RECOGNIZED') {
          deviceTrustScore -= 50;
        }

        const deviceVerdicts = payload?.deviceIntegrity?.deviceRecognitionVerdict || [];
        if (!deviceVerdicts.includes('MEETS_BASIC_INTEGRITY')) {
          deviceTrustScore -= 30;
        }
      } catch (err: any) {
        // A token that fails to decode is a stronger signal than no token at
        // all — it means something produced one that Google won't vouch for.
        // Previously this was warn-and-continue with no score impact.
        logger.warn('Play Integrity Verification Failed', { userId, error: err.message });
        if (integrityRequired) deviceTrustScore -= 60;
      }
    }

    // Save or update THIS user's footprint for THIS device. Deliberately
    // keyed on (userId, deviceIdHash) — not deviceIdHash alone — so that
    // when a different user registers the same physical device, it creates
    // its own row instead of overwriting/hiding the original one. That's
    // what makes the cross-user check below possible at all.
    const previous = await prisma.deviceFingerprint.findUnique({
      where: { userId_deviceIdHash: { userId, deviceIdHash: deviceHash } },
      select: { isRooted: true, trustScore: true },
    });

    const device = await prisma.deviceFingerprint.upsert({
      where: { userId_deviceIdHash: { userId, deviceIdHash: deviceHash } },
      update: {
        lastIpAddress: clientIp,
        osVersion,
        timezone,
        isRooted: rooted,
        isEmulator: !!isEmulator,
        trustScore: deviceTrustScore
      },
      create: {
        userId,
        deviceIdHash: deviceHash,
        osVersion: osVersion || 'unknown',
        isRooted: rooted,
        isEmulator: !!isEmulator,
        lastIpAddress: clientIp,
        timezone: timezone || 'unknown',
        trustScore: deviceTrustScore
      }
    });

    // Surface the strong tampering signals as fraud incidents, not just a
    // lowered score — these are the ones an analyst should see in FraudLogs.
    // Only on a change: this runs on every app launch, and filing a HIGH
    // incident each time buried real signals in the fraud log.
    const newlyFlagged = !previous || (!previous.isRooted && rooted) || previous.trustScore > deviceTrustScore;
    if ((isHooked === true || rooted) && newlyFlagged) {
      await logFraud(userId, isHooked === true ? 'HOOKING_FRAMEWORK_DETECTED' : 'ROOTED_DEVICE', 'HIGH', {
        deviceHash, isRooted: rooted, isHooked: isHooked === true, isEmulator: !!isEmulator, trustScore: deviceTrustScore,
      }).catch(() => undefined);
    }

    // Check for Device Cloning (Same deviceHash used by completely different users)
    const usersOnDevice = await prisma.deviceFingerprint.findMany({
      where: { deviceIdHash: deviceHash },
      select: { userId: true }
    });

    const uniqueUsers = new Set(usersOnDevice.map(d => d.userId));
    // More than MAX_ACCOUNTS_PER_DEVICE accounts on one physical device is
    // treated as a farm. Configurable: a shared family phone legitimately has
    // two or three.
    const maxAccountsPerDevice = Number(process.env.MAX_ACCOUNTS_PER_DEVICE || 3);
    if (uniqueUsers.size > maxAccountsPerDevice) {
      await logFraud(userId, 'DEVICE_CLONING_FARM', 'CRITICAL', { deviceHash, users: Array.from(uniqueUsers) });
      
      // Auto Ban user if they are part of a massive device farm
      await prisma.user.update({
        where: { id: userId },
        data: { riskScore: 100, banned: true }
      });
    }

    res.json({ message: 'Device registered securely', trustScore: deviceTrustScore });
  } catch (error: any) {
    sendServerError(res, error);
  }
};
