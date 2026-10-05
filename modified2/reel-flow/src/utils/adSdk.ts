import { useEffect, useState } from 'react';
import mobileAds, { AdsConsent, MaxAdContentRating } from 'react-native-google-mobile-ads';
import { requestTrackingPermissionsAsync } from 'expo-tracking-transparency';
import { isRealDevice } from './deviceSafety';

/**
 * Single owner of AdMob SDK start-up.
 *
 * Order matters: consent (UMP) -> ATT -> request configuration -> initialize.
 * Ad requests used to be created and loaded from component effects with no
 * ordering against any of that, so the first requests could go out before
 * consent was gathered or the SDK was initialized. Every `ad.load()` now goes
 * through loadAdWhenReady(), which waits for this to finish.
 *
 * It never rejects: if initialization is skipped (emulator in a release
 * build) or fails, `adsAvailable` resolves false and loads are dropped, so
 * callers' existing ERROR / timeout paths handle the "no ad" case.
 */
let initPromise: Promise<boolean> | null = null;
let ready = false;

export const initializeAds = (): Promise<boolean> => {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const realDevice = await isRealDevice();
      if (!realDevice && !__DEV__) {
        console.warn('Ad SDK disabled: running on emulator');
        return false;
      }

      // EEA/UK/US-state consent form. A no-op where no form is required or no
      // message is configured in the AdMob console.
      try {
        await AdsConsent.gatherConsent();
      } catch (error) {
        console.warn('Ad consent flow failed:', error);
      }

      // iOS App Tracking Transparency (no-op on Android).
      await requestTrackingPermissionsAsync().catch(() => undefined);

      await mobileAds().setRequestConfiguration({
        maxAdContentRating: MaxAdContentRating.G,
        tagForChildDirectedTreatment: false,
        tagForUnderAgeOfConsent: false,
      });
      await mobileAds().initialize();

      // Where consent is required and was not granted, the SDK reports that
      // ads cannot be requested; honour it.
      try {
        const info = await AdsConsent.getConsentInfo();
        if (info && info.canRequestAds === false) return false;
      } catch {
        // Consent state unavailable — treat as allowed.
      }

      ready = true;
      return true;
    } catch (error) {
      console.warn('Failed to initialize AdMob SDK:', error);
      return false;
    }
  })();

  return initPromise;
};

export const adsAvailable = (): Promise<boolean> => initializeAds();
export const areAdsReady = (): boolean => ready;

/**
 * Drop-in replacement for `ad.load()`. Waits for SDK start-up and never
 * throws synchronously. If ads are unavailable the load is simply not issued,
 * which the caller's timeout/ERROR handling treats as a failed ad.
 */
export const loadAdWhenReady = (ad: { load: () => void }, onUnavailable?: () => void): void => {
  adsAvailable().then((ok) => {
    if (!ok) {
      onUnavailable?.();
      return;
    }
    try {
      ad.load();
    } catch {
      onUnavailable?.();
    }
  });
};

/**
 * Ad request options. Personalization is decided by the UMP consent result and
 * ATT, not hard-coded: forcing non-personalized-only for everyone discards the
 * revenue of every user who has consented.
 */
export const adRequestOptions = {} as const;

/**
 * Preloaded rewarded/interstitial ads expire after about an hour; showing an
 * expired one fires ERROR. Callers discard a preload older than this.
 */
export const PRELOAD_MAX_AGE_MS = 50 * 60 * 1000;

/**
 * For components that request ads at render time (banner, native): true only
 * once the SDK is initialized with consent, so they never fire a request early.
 */
export const useAdsAvailable = (): boolean => {
  const [available, setAvailable] = useState(ready);
  useEffect(() => {
    let mounted = true;
    adsAvailable().then((ok) => { if (mounted) setAvailable(ok); });
    return () => { mounted = false; };
  }, []);
  return available;
};
