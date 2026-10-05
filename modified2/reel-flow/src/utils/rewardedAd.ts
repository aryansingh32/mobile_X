import {
  AdEventType,
  RewardedAd,
  RewardedAdEventType,
  RewardedInterstitialAd,
} from 'react-native-google-mobile-ads';
import { getSsvCustomData } from '../api/rewards';
import { loadAdWhenReady, PRELOAD_MAX_AGE_MS } from './adSdk';

export type RewardedKind = 'rewarded' | 'rewarded_interstitial';
export type AnyRewardedAd = RewardedAd | RewardedInterstitialAd;

/** How long a triggered (non-preloaded) ad may take to load before we give up. */
export const AD_LOAD_TIMEOUT_MS = 20_000;

/**
 * Builds a rewarded ad whose SSV custom_data is minted by the server, so the
 * reward callback is credited to the right user and ad type no matter what a
 * modified client would send.
 *
 * Resolves null (never rejects) when the token can't be obtained — e.g.
 * offline. The server refuses unsigned callbacks, so showing the ad anyway
 * would make the user watch a full video for coins that can never arrive.
 * Callers treat null exactly like a failed ad load.
 */
export const buildRewardedAd = async (
  kind: RewardedKind,
  unitId: string,
  adType: string,
  deviceId: string | null,
): Promise<AnyRewardedAd | null> => {
  const customData = await getSsvCustomData(adType, deviceId);
  if (!customData) return null;
  const options = { serverSideVerificationOptions: { customData } };
  return kind === 'rewarded'
    ? RewardedAd.createForAdRequest(unitId, options)
    : RewardedInterstitialAd.createForAdRequest(unitId, options);
};

type PreloadOptions = {
  kind: RewardedKind;
  unitId: string;
  adType: string;
  deviceId: string | null;
  /** Called once the ad has loaded and is ready to show. */
  onReady: (ad: AnyRewardedAd) => void;
  /** Called if a ready ad sat unused long enough to expire. */
  onExpire: (ad: AnyRewardedAd) => void;
  attempt?: number;
};

/**
 * Background preload with retry. Ads that fail to load are retried with
 * backoff (3 attempts), and a loaded ad that goes unused is reported expired
 * so the caller stops handing a dead ad to the show path.
 */
export const preloadRewardedAd = (options: PreloadOptions): void => {
  const { kind, unitId, adType, deviceId, onReady, onExpire, attempt = 0 } = options;
  const retry = () => {
    if (attempt < 3) {
      setTimeout(() => preloadRewardedAd({ ...options, attempt: attempt + 1 }), 30_000 * (attempt + 1));
    }
  };
  buildRewardedAd(kind, unitId, adType, deviceId).then((ad) => {
    if (!ad) {
      retry();
      return;
    }
    const unsubLoaded = ad.addAdEventListener(RewardedAdEventType.LOADED, () => {
      unsubLoaded();
      unsubError();
      onReady(ad);
      setTimeout(() => onExpire(ad), PRELOAD_MAX_AGE_MS);
    });
    const unsubError = ad.addAdEventListener(AdEventType.ERROR, () => {
      unsubLoaded();
      unsubError();
      retry();
    });
    loadAdWhenReady(ad);
  });
};

/** Placeholder passed to a trigger's failure path when no ad could be built. */
export const NO_AD_ERROR = new Error('could not start ad (reward token unavailable)');
