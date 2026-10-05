import apiClient from './client';
import DeviceInfo from 'react-native-device-info';
import { getDeviceIntegritySignals } from '../utils/deviceSafety';

export const getProfile = async () => {
  const { data } = await apiClient.get('/api/users/profile');
  return data.data;
};

export const getBalance = async () => {
  const { data } = await apiClient.get('/api/users/profile');
  return data.data?.coins || 0;
};

export const getDailyMissions = async () => {
  const { data } = await apiClient.get('/api/users/missions/daily');
  return data.data;
};

/** Missions plus the admin-configured all-complete bonus. */
export const getDailyMissionsWithBonus = async () => {
  const { data } = await apiClient.get('/api/users/missions/daily');
  return { missions: (data.data ?? []) as any[], bonusCoins: typeof data.bonusCoins === 'number' ? data.bonusCoins : null };
};

export const syncStreak = async () => {
  const { data } = await apiClient.post('/api/users/streak/sync');
  return data.data;
};

export const updateFcmToken = async (fcmToken: string) => {
  await apiClient.put('/api/users/fcm-token', { fcmToken });
};

export const trackActivity = async (currentScreen: string) => {
  const { data } = await apiClient.post('/api/users/activity', { currentScreen });
  return data.data;
};

export const deleteAccount = async () => {
  const { data } = await apiClient.delete('/api/users/account', { data: { confirmation: 'DELETE' } });
  return data;
};

export const claimDailyBonus = async () => {
  const { data } = await apiClient.post('/api/users/daily-bonus');
  return data as { claimed: boolean; coinsEarned?: number; nextBonus?: string; message?: string };
};

export const claimDailyMissions = async () => {
  const { data } = await apiClient.post('/api/users/missions/daily/claim');
  return data as { claimed: boolean; coinsEarned?: number; nextBonus?: string; message?: string };
};

export const registerFingerprint = async () => {
  const hardwareId = await DeviceInfo.getUniqueId();
  const deviceModel = await DeviceInfo.getModel();
  const manufacturer = await DeviceInfo.getManufacturer();
  const osVersion = await DeviceInfo.getSystemVersion();
  const isEmulator = await DeviceInfo.isEmulator();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  
  // STILL NOT IMPLEMENTED — deliberately.
  //
  // The backend side is ready and waiting: fingerprintController decodes and
  // scores a token, ANDROID_PACKAGE_NAME is correct, and
  // PLAY_INTEGRITY_REQUIRED turns enforcement on. What's missing is a client
  // module to mint the token, and the only published option
  // (react-native-google-play-integrity) ships no codegenConfig — it's an
  // old-architecture bridge module, while this app runs the New Architecture
  // on RN 0.81. Adding it risks breaking the native build outright.
  //
  // To finish this you need either a maintained New-Architecture module or a
  // small local Expo module wrapping Play Integrity's
  // StandardIntegrityManager, plus the Google Cloud project linked to Play
  // Console. Until then, everything below is self-reported and forgeable by a
  // patched build, and PLAY_INTEGRITY_REQUIRED must stay false — enabling it
  // now would drop every device below MIN_DEVICE_TRUST_SCORE and block all
  // reward claims.
  const playIntegrityToken = '';

  const aaid = await DeviceInfo.getAndroidId().catch(() => 'unknown');
  const gsfId = 'unknown'; // Needs specific native module

  // Real integrity probes (jail-monkey). This previously sent
  // `isRooted: await DeviceInfo.isEmulator()` — react-native-device-info has
  // no root check at all, so that asserted "not rooted" for every real
  // device, a claim the client had no basis for making. `isHooked` in
  // particular is the Frida/Xposed detection that "mod menu" tooling relies
  // on. All of it is still self-reported and forgeable by a patched build;
  // the backend treats it as a signal, not as proof.
  const integrity = await getDeviceIntegritySignals();

  const { data } = await apiClient.post('/api/users/fingerprint', {
    hardwareId,
    deviceModel,
    manufacturer,
    osVersion,
    isEmulator,
    timezone,
    playIntegrityToken,
    aaid,
    gsfId,
    isRooted: integrity.isRooted,
    isHooked: integrity.isHooked,
    isDebugged: integrity.isDebugged,
    canMockLocation: integrity.canMockLocation,
    adbEnabled: integrity.adbEnabled,
  });
  return data;
};
