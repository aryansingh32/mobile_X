import DeviceInfo from 'react-native-device-info';
import JailMonkey from 'jail-monkey';

export const isRealDevice = async (): Promise<boolean> => {
  const isEmulator = await DeviceInfo.isEmulator();
  return !isEmulator;
};

export const getDeviceId = async (): Promise<string> => {
  return await DeviceInfo.getUniqueId();
};

export interface DeviceIntegritySignals {
  /** Rooted (Android) or jailbroken (iOS). */
  isRooted: boolean;
  /**
   * A native hooking framework (Frida, Xposed, Substrate) was detected — the
   * machinery behind "mod menus" that patch reward logic at runtime.
   */
  isHooked: boolean;
  /** Running under a debugger. */
  isDebugged: boolean;
  /** Android only: mock locations are enabled. */
  canMockLocation: boolean;
  /** Android only: ADB debugging is switched on. */
  adbEnabled: boolean;
  /** Android only: app is installed on external storage. */
  isOnExternalStorage: boolean;
}

/**
 * Best-effort on-device integrity signals.
 *
 * react-native-device-info has no root check, so this previously reported
 * `isRooted: await DeviceInfo.isEmulator()` — which asserted "not rooted" for
 * every real device, a claim the client had no basis for. jail-monkey does
 * perform genuine checks.
 *
 * These are still CLIENT-SIDE signals and a patched build can return whatever
 * it likes for all of them. They raise the effort required; they are not a
 * trust boundary. Server-verifiable attestation (Play Integrity) is the only
 * thing in this system that a modified client cannot simply lie about, and
 * the backend prices these self-reported values accordingly.
 *
 * Every field is individually guarded: jail-monkey throws on some platforms
 * and in Expo Go, and a failed integrity probe must never crash the app.
 */
export const getDeviceIntegritySignals = async (): Promise<DeviceIntegritySignals> => {
  const safely = <T>(probe: () => T, fallback: T): T => {
    try {
      return probe();
    } catch {
      return fallback;
    }
  };

  const safelyAsync = async <T>(probe: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await probe();
    } catch {
      return fallback;
    }
  };

  return {
    isRooted: safely(() => JailMonkey.isJailBroken(), false),
    isHooked: safely(() => JailMonkey.hookDetected(), false),
    isDebugged: await safelyAsync(() => JailMonkey.isDebuggedMode(), false),
    canMockLocation: safely(() => JailMonkey.canMockLocation(), false),
    adbEnabled: safely(() => JailMonkey.AdbEnabled(), false),
    isOnExternalStorage: safely(() => JailMonkey.isOnExternalStorage(), false),
  };
};
