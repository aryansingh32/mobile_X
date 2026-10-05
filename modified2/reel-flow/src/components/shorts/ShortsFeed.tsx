import { useShallow } from 'zustand/react/shallow';
import axios from 'axios';
import React, { useRef, useState, useCallback, useMemo, useEffect } from 'react';
import { View, StyleSheet, Dimensions, FlatList, ViewToken, Platform, Text, Pressable, Alert, ActivityIndicator, Animated, AppState, Image } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { triggerHaptic } from '../../utils/haptics';
import { ShortItem, type ShortData, type ShortItemHandle } from './ShortItem';
import { fetchShorts, reportShortWatch } from '../../api/shorts';
import { useAppStore } from '../../store/useAppStore';
import { useConfigStore } from '../../store/useConfigStore';
import DeviceInfo from 'react-native-device-info';
import { RewardedInterstitialAd, RewardedAd, RewardedAdEventType, AdEventType, TestIds } from 'react-native-google-mobile-ads';
import { buildRewardedAd, preloadRewardedAd as preloadRewarded, AD_LOAD_TIMEOUT_MS } from '../../utils/rewardedAd';
import { loadAdWhenReady } from '../../utils/adSdk';
import { scheduleBalanceResync } from '../../utils/rewardSync';
import { claimAdReward } from '../../api/rewards';
import CoinRain from '../ui/CoinRain';
import { useAdPlacement, isAdPenalized, getAdPenaltyRemainingSeconds } from '../../hooks/useAdPlacement';
import { reportAdEvent } from '../../api/config';
import { reportAdEventWithPenaltyCheck, formatAdPenaltyMessage } from '../../utils/adFarmingGuard';
import { useAdUnitId } from '../../hooks/useAdUnitId';
import { getDeviceId } from '../../utils/deviceSafety';
import { ShatterWrapper } from '../ui/ShatterWrapper';
import { VIBIcon } from '../ui/VIBIcon';
import { MOTION } from '../../constants/theme';

const { width: windowWidth, height: windowHeight } = Dimensions.get('window');

// ── ShortsFeedShimmer ─────────────────────────────────────────────────────────
// Shows animated shimmer placeholder cards while the initial shorts feed loads.
function ShortsFeedShimmer({ width, height }: { width: number; height: number }) {
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(anim, { toValue: 1, duration: 800, useNativeDriver: true }),
        Animated.timing(anim, { toValue: 0, duration: 800, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [anim]);

  const shimmerOpacity = anim.interpolate({ inputRange: [0, 1], outputRange: [0.25, 0.55] });

  return (
    <View style={{ width, height, backgroundColor: '#000' }}>
      {/* Full-screen thumbnail shimmer */}
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: '#1A1A1A', opacity: shimmerOpacity },
        ]}
      />
      {/* Bottom info strip shimmer */}
      <View style={{ position: 'absolute', bottom: 100, left: 16, right: 80, gap: 8 }}>
        <Animated.View style={{ width: '60%', height: 16, borderRadius: 8, backgroundColor: '#2A2A2A', opacity: shimmerOpacity }} />
        <Animated.View style={{ width: '40%', height: 12, borderRadius: 6, backgroundColor: '#2A2A2A', opacity: shimmerOpacity }} />
        <Animated.View style={{ width: '30%', height: 12, borderRadius: 6, backgroundColor: '#2A2A2A', opacity: shimmerOpacity }} />
      </View>
      {/* Right rail shimmer (shows structure without the actual buttons) */}
      <View style={{ position: 'absolute', right: 12, bottom: 120, gap: 20 }}>
        <Animated.View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#2A2A2A', opacity: shimmerOpacity }} />
        <Animated.View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#2A2A2A', opacity: shimmerOpacity }} />
      </View>
    </View>
  );
}

// Each mounted WebView is a full Chromium renderer running the YouTube player
// (roughly 80-200 MB). The normal window keeps up to four alive (1 behind,
// active, 2 ahead), which is the most likely OOM-kill on 2-3 GB Android
// phones. Below 4 GB, keep only the active video and the next one.
const LOW_MEMORY_DEVICE = (() => {
  try {
    const total = DeviceInfo.getTotalMemorySync();
    return Number.isFinite(total) && total > 0 && total < 4 * 1024 * 1024 * 1024;
  } catch {
    return false;
  }
})();

export const ShortsFeed = React.memo(function ShortsFeed({ startVideoId, onVideoStarted, isFocused = true }: { startVideoId?: string | null; onVideoStarted?: () => void; isFocused?: boolean } = {}) {
  const insets = useSafeAreaInsets();
  const { isAdPlaying, setAdPlaying, canWatchAd, incrementAdCount, updateBalance, trackEvent } = useAppStore(useShallow(s => ({ isAdPlaying: s.isAdPlaying, setAdPlaying: s.setAdPlaying, canWatchAd: s.canWatchAd, incrementAdCount: s.incrementAdCount, updateBalance: s.updateBalance, trackEvent: s.trackEvent })));
  
  const { config: interstitialPlacement, canShow: canShowInterstitial, recordShown: recordIntShown } = useAdPlacement('shorts_feed_interstitial');
  const { config: rewardedPlacement, canShow: canShowRewarded, recordShown: recordRevShown } = useAdPlacement('shorts_feed_rewarded_card');
  // Fix: use REWARDED_INTERSTITIAL not REWARDED_INTERSTITIAL_SHORTS — must match backend AD_UNIT_KEY_LOOKUP
  const adUnitInterstitial = useAdUnitId(interstitialPlacement?.adUnitKey ?? 'REWARDED_INTERSTITIAL', TestIds.REWARDED_INTERSTITIAL);
  const adUnitVideo = useAdUnitId(rewardedPlacement?.adUnitKey ?? 'REWARDED', TestIds.REWARDED);
  const rewardedCoins = useConfigStore(s => s.adRewardRules['REWARDED']?.coinsAwarded ?? 100);

  // Pre-loaded ads for instant display (eliminates 10s+ load delay)
  const preloadedInterstitialRef = useRef<RewardedInterstitialAd | null>(null);
  const preloadedRewardedRef = useRef<RewardedAd | null>(null);
  const preloadedInterstitialReadyRef = useRef(false);
  const preloadedRewardedReadyRef = useRef(false);
  
  const [items, setItems] = useState<ShortData[]>([]);
  const [isLoading, setIsLoading] = useState(true); // Explicit loading — shimmer always shows on first open
  const [activeIndex, setActiveIndex] = useState(0);
  const [cursor, setCursor] = useState<number | null>(null);
  const [fetchingMore, setFetchingMore] = useState(false);
  const [uiLocked, setUiLocked] = useState(false);
  const [coinRain, setCoinRain] = useState({ visible: false, amount: 0 });
  const [loadingAdId, setLoadingAdId] = useState<string | null>(null);
  const [shatteringAdId, setShatteringAdId] = useState<string | null>(null);
  // Ad cards whose ad has already run (each card shows one ad).
  const usedAdCardIdsRef = useRef<Set<string>>(new Set());
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const itemsSinceLastAd = useRef(0);
  // Client-side seen video tracking — prevents same videos from reshowing this session
  const seenVideoIds = useRef<Set<string>>(new Set());
  const abortControllerRef = useRef<AbortController | null>(null);
  
  // Single shared scale value for the "Watch & Earn" opt-in CTA — only one such
  // card is ever active/interactive at a time, so one Animated.Value suffices.
  const optInScale = useRef(new Animated.Value(1)).current;
  const onOptInPressIn = () => {
    Animated.spring(optInScale, { toValue: MOTION.press_scale, useNativeDriver: true, ...MOTION.spring_snappy }).start();
  };
  const onOptInPressOut = () => {
    Animated.spring(optInScale, { toValue: 1, useNativeDriver: true, ...MOTION.spring_snappy }).start();
  };

  const flatListRef = useRef<FlatList<ShortData>>(null);
  const prevActiveRef = useRef(0);
  // When the currently-active short became active, so the *real* dwell time
  // can be reported to the server when the user scrolls away from it.
  const activeSinceRef = useRef(Date.now());
  // Keyed by item id so ShortsFeed can command a specific ShortItem's WebView
  // directly (pauseAndMute) the instant the active index changes, instead of
  // waiting for a prop change to flow through that item's own re-render.
  const itemHandlesRef = useRef<Map<string, ShortItemHandle>>(new Map());
  const isScrollingRef = useRef(false);
  const interstitialRef = useRef<RewardedInterstitialAd | null>(null);
  const nextAdTargetRef = useRef<'INTERSTITIAL' | 'REWARDED'>('INTERSTITIAL');

  // Intercept app state to cancel ad rewards if backgrounded mid-ad
  const appStateRef = useRef(AppState.currentState);
  const adAbortedRef = useRef(false);
  // Ad card to remove as soon as the app is visible again after its reward;
  // the SDK's CLOSED event arrives a couple of seconds later.
  const exitAfterAdRef = useRef<string | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && exitAfterAdRef.current) {
        setLoadingAdId(null);
        setShatteringAdId(exitAfterAdRef.current);
        exitAfterAdRef.current = null;
      }
      if (isAdPlaying && state === 'background') {
        adAbortedRef.current = true;
      }
      appStateRef.current = state;
    });
    return () => sub.remove();
  }, [isAdPlaying]);

  const bottomNavHeight = 76 + insets.bottom;
  const feedHeight = windowHeight - insets.top - bottomNavHeight;

  const loadData = async (isLoadMore = false) => {
    if (isLoadMore && (!cursor || fetchingMore)) return;
    // Cancel any still-in-flight fetch (e.g. a slow initial load superseded
    // by a retry tap) before starting a new one, and so unmount can cancel
    // whatever's outstanding without touching state on the way out.
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      if (isLoadMore) setFetchingMore(true);
      else setIsLoading(true);
      // Pass seen video IDs to backend to avoid reshowing same videos this session
      const excludeIds = isLoadMore ? Array.from(seenVideoIds.current).slice(-100) : [];
      const res = await fetchShorts(isLoadMore ? cursor! : undefined, 10, excludeIds, controller.signal);

      let fetchedItems: ShortData[] = res.data.map((item: any) => ({
        id: item.videoId,
        username: 'Creator',
        avatar: '',
        caption: item.title || 'Amazing short video!',
        sound: 'Original Sound',
        likes: 0,
        comments: 0,
        coins: 0,
        type: 'NORMAL'
      }));

      // Register every fetched video as "seen" immediately, not just ones the
      // user actually scrolls to — seenVideoIds is what becomes excludeIds
      // on the *next* page fetch. It used to only grow as videos were
      // watched, so a video still sitting unwatched further down the current
      // batch wasn't excluded yet and could come back in the next batch,
      // producing a duplicate id in `items` — React's "two children with the
      // same key" error, and the duplicate WebView instance that comes with it.
      // Also drop anything already in the list as a second guard, in case a
      // duplicate slips through for some other reason (e.g. the backend's
      // YouTube-API fallback path serving the same video across two calls).
      const existingIds = new Set(items.map((i) => i.id));
      fetchedItems = fetchedItems.filter((item) => {
        if (existingIds.has(item.id)) return false;
        seenVideoIds.current.add(item.id);
        return true;
      });

      // Ad Injection
      if (fetchedItems.length > 0) {
        const totalItems = items.length + fetchedItems.length;
        itemsSinceLastAd.current += fetchedItems.length;
        
        const tryShowInterstitial = () => {
          if (canShowInterstitial(itemsSinceLastAd.current, totalItems)) {
            fetchedItems.splice(fetchedItems.length - 1, 0, {
              id: `ad_rit_${Math.random().toString(36).substring(7)}`,
              username: '', avatar: '', caption: '', sound: '', likes: 0, comments: 0, coins: 0,
              type: 'REWARDED_INTERSTITIAL_TRIGGER'
            });
            recordIntShown();
            itemsSinceLastAd.current = 0;
            nextAdTargetRef.current = 'REWARDED';
            return true;
          }
          return false;
        };

        const tryShowRewarded = () => {
          if (canShowRewarded(itemsSinceLastAd.current, totalItems)) {
            fetchedItems.splice(Math.floor(fetchedItems.length / 2), 0, {
              id: `ad_rv_${Math.random().toString(36).substring(7)}`,
              username: '', avatar: '', caption: '', sound: '', likes: 0, comments: 0, coins: rewardedCoins,
              type: 'REWARDED_VIDEO_CARD'
            });
            recordRevShown();
            itemsSinceLastAd.current = 0;
            nextAdTargetRef.current = 'INTERSTITIAL';
            return true;
          }
          return false;
        };

        if (nextAdTargetRef.current === 'INTERSTITIAL') {
          if (!tryShowInterstitial()) tryShowRewarded();
        } else {
          if (!tryShowRewarded()) tryShowInterstitial();
        }
      }

      setItems(prev => isLoadMore ? [...prev, ...fetchedItems] : fetchedItems);
      setCursor(res.nextCursor);

      // If we have a startVideoId, scroll to it on initial load
      if (!isLoadMore && startVideoId) {
        const idx = fetchedItems.findIndex(
          (item) => item.id === startVideoId || item.id?.toString() === startVideoId
        );
        if (idx >= 0) {
          setTimeout(() => {
            flatListRef.current?.scrollToIndex({ index: idx, animated: false });
            if (onVideoStarted) onVideoStarted();
          }, 300);
        } else if (onVideoStarted) {
          onVideoStarted();
        }
      }
    } catch (err) {
      // Aborted (unmount, or superseded by a newer call) — a newer request
      // already owns state, or there's no component left to update it.
      if (axios.isCancel(err)) return;
      // Never show developer error details to users
    } finally {
      if (!controller.signal.aborted) {
        setFetchingMore(false);
        setIsLoading(false); // Always clear loading state after first fetch
      }
    }
  };

  // Handles a startVideoId arriving *after* the initial load — e.g. the user
  // opens Home's "watch this video" a second time while this feed is still
  // mounted from an earlier visit (it stays mounted across tab switches now,
  // so the mount-time loadData() path below only fires once, on first visit).
  const prevStartVideoIdRef = useRef(startVideoId);
  useEffect(() => {
    if (!startVideoId || startVideoId === prevStartVideoIdRef.current || isLoading) return;
    prevStartVideoIdRef.current = startVideoId;
    const idx = items.findIndex((item) => item.id === startVideoId || item.id?.toString() === startVideoId);
    if (idx >= 0) {
      setTimeout(() => {
        flatListRef.current?.scrollToIndex({ index: idx, animated: false });
        onVideoStarted?.();
      }, 300);
    } else {
      onVideoStarted?.();
    }
  }, [startVideoId, items, isLoading, onVideoStarted]);

  useEffect(() => {
    loadData();
    getDeviceId().then(setDeviceId).catch(() => {});
    return () => abortControllerRef.current?.abort();
  }, []);

  useEffect(() => {
    if (deviceId) {
      if (adUnitInterstitial) preloadInterstitialAd();
      if (adUnitVideo) preloadRewardedVideoAd();
    }
  }, [deviceId, adUnitInterstitial, adUnitVideo]);

  // ── Pre-loading helpers ──────────────────────────────────
  // Background pre-load — runs silently; when user triggers an ad the
  // pre-loaded instance shows instantly instead of waiting 10+ seconds.
  // customData is minted by the server (see utils/rewardedAd.ts).
  const preloadInterstitialAd = () => {
    if (!adUnitInterstitial || !deviceId) return;
    preloadedInterstitialReadyRef.current = false;
    preloadRewarded({
      kind: 'rewarded_interstitial',
      unitId: adUnitInterstitial,
      adType: 'REWARDED_INTERSTITIAL',
      deviceId,
      onReady: (ad) => {
        preloadedInterstitialRef.current = ad as RewardedInterstitialAd;
        preloadedInterstitialReadyRef.current = true;
      },
      onExpire: (ad) => {
        if (preloadedInterstitialRef.current === ad) {
          preloadedInterstitialRef.current = null;
          preloadedInterstitialReadyRef.current = false;
        }
      },
    });
  };

  const preloadRewardedVideoAd = () => {
    if (!adUnitVideo || !deviceId) return;
    preloadedRewardedReadyRef.current = false;
    preloadRewarded({
      kind: 'rewarded',
      unitId: adUnitVideo,
      adType: 'REWARDED',
      deviceId,
      onReady: (ad) => {
        preloadedRewardedRef.current = ad as RewardedAd;
        preloadedRewardedReadyRef.current = true;
      },
      onExpire: (ad) => {
        if (preloadedRewardedRef.current === ad) {
          preloadedRewardedRef.current = null;
          preloadedRewardedReadyRef.current = false;
        }
      },
    });
  };

  const triggerPostAdLockout = () => {
    setUiLocked(true);
    setTimeout(() => setUiLocked(false), 1500);
  };

  /**
   * Shared show/lifecycle for both Shorts ad formats. Always releases the
   * global ad lock: on CLOSED, on ERROR, and if the ad never loads within
   * AD_LOAD_TIMEOUT_MS (previously there was no ERROR path at all, so a failed
   * load left isAdPlaying true and froze every ad trigger in the app).
   */
  const runShortsAd = (
    ad: any,
    wasPreloaded: boolean,
    cfg: {
      placementKey: string;
      adType: 'REWARDED' | 'REWARDED_INTERSTITIAL';
      sessionId: string;
      adCardId: string;
      coins: number;
      repreload: () => void;
    },
  ) => {
    const { placementKey, adType, sessionId, adCardId, coins, repreload } = cfg;
    let settled = false;
    let loadTimer: ReturnType<typeof setTimeout> | null = null;
    const clearLoadTimer = () => { if (loadTimer) { clearTimeout(loadTimer); loadTimer = null; } };

    const showAd = () => {
      clearLoadTimer();
      reportAdEvent({ placementKey, adType, eventType: 'LOADED', screen: 'SHORTS', sessionId });
      ad.show();
    };

    const finish = () => {
      unsubscribeLoaded(); unsubscribeEarned(); unsubscribeClosed(); unsubscribeError();
    };

    const fail = (error?: any) => {
      if (settled) return;
      settled = true;
      clearLoadTimer();
      reportAdEvent({ placementKey, adType, eventType: 'FAILED_TO_LOAD', screen: 'SHORTS', sessionId, errorCode: error?.message });
      setAdPlaying(false);
      setLoadingAdId(null);
      finish();
      // Drop the ad card so the user isn't left on a dead "Loading video…" slide.
      setShatteringAdId(adCardId);
      repreload();
    };

    const unsubscribeLoaded = ad.addAdEventListener(RewardedAdEventType.LOADED, showAd);

    const unsubscribeEarned = ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => {
      // SSV credits the coins server-side, whether or not the app was
      // backgrounded mid-ad. So the earn is always reflected (optimistically)
      // and reconciled with the real balance — the old "Reward cancelled"
      // message told users they'd lost coins the server had actually paid.
      updateBalance(coins);
      incrementAdCount();
      setCoinRain({ visible: true, amount: coins });
      triggerHaptic('success', 'haptics_ad_reward');
      reportAdEvent({ placementKey, adType, eventType: 'EARNED_REWARD', screen: 'SHORTS', sessionId });
      scheduleBalanceResync(coins);
      exitAfterAdRef.current = adCardId;
    });

    const unsubscribeClosed = ad.addAdEventListener(AdEventType.CLOSED, () => {
      settled = true;
      clearLoadTimer();
      reportAdEventWithPenaltyCheck({ placementKey, adType, eventType: 'DISMISSED', screen: 'SHORTS', sessionId });
      setAdPlaying(false);
      triggerPostAdLockout();
      finish();
      exitAfterAdRef.current = null;
      setLoadingAdId(null);
      setShatteringAdId(adCardId);
      // Pre-load next ad immediately after close
      repreload();
    });

    const unsubscribeError = ad.addAdEventListener(AdEventType.ERROR, fail);

    if (wasPreloaded) {
      showAd();
    } else {
      loadTimer = setTimeout(() => fail(new Error('ad load timed out')), AD_LOAD_TIMEOUT_MS);
      loadAdWhenReady(ad, () => fail(new Error('ads unavailable')));
    }
  };

  const failNoAd = (cfg: { placementKey: string; adType: string; sessionId: string; adCardId: string }) => {
    reportAdEvent({
      placementKey: cfg.placementKey,
      adType: cfg.adType,
      eventType: 'FAILED_TO_LOAD',
      screen: 'SHORTS',
      sessionId: cfg.sessionId,
      errorCode: 'ssv_token_unavailable',
    });
    setAdPlaying(false);
    setLoadingAdId(null);
    setShatteringAdId(cfg.adCardId);
  };

  const handleInterstitialTrigger = (adCardId: string) => {
    // This card is injected automatically, so when no ad can be shown (penalty,
    // daily limit, another ad up, nothing preloaded) the card is simply
    // dropped — no alert. It used to claim "Slow down… available again in 0
    // seconds" whenever the preload hadn't finished, and its load fallback
    // below it was unreachable.
    if (!adUnitInterstitial || isAdPlaying || isAdPenalized() || !canWatchAd()) {
      setShatteringAdId(adCardId);
      return;
    }

    setAdPlaying(true);
    adAbortedRef.current = false;
    const sessionId = `shorts-int-${Date.now()}`;

    reportAdEvent({
      placementKey: 'shorts_feed_interstitial',
      adType: 'REWARDED_INTERSTITIAL',
      eventType: 'REQUESTED',
      screen: 'SHORTS',
      sessionId,
    });

    const preloadedAd = preloadedInterstitialReadyRef.current ? preloadedInterstitialRef.current : null;
    preloadedInterstitialRef.current = null;
    preloadedInterstitialReadyRef.current = false;

    const cfg = {
      placementKey: 'shorts_feed_interstitial',
      adType: 'REWARDED_INTERSTITIAL' as const,
      sessionId,
      adCardId,
      coins: useConfigStore.getState().adRewardRules['REWARDED_INTERSTITIAL']?.coinsAwarded ?? 50,
      repreload: preloadInterstitialAd,
    };
    if (preloadedAd) {
      runShortsAd(preloadedAd, true, cfg);
    } else {
      buildRewardedAd('rewarded_interstitial', adUnitInterstitial, 'REWARDED_INTERSTITIAL', deviceId)
        .then((ad) => (ad ? runShortsAd(ad, false, cfg) : failNoAd(cfg)));
    }
  };

  const handleVideoOptInTrigger = (adCardId: string) => {
    if (!adUnitVideo || !canWatchAd() || isAdPlaying || usedAdCardIdsRef.current.has(adCardId)) return;
    if (isAdPenalized()) {
      triggerHaptic('warning');
      Alert.alert('Slow down a bit', formatAdPenaltyMessage(getAdPenaltyRemainingSeconds()));
      return;
    }

    usedAdCardIdsRef.current.add(adCardId);
    setAdPlaying(true);
    setLoadingAdId(adCardId);
    adAbortedRef.current = false;
    const sessionId = `shorts-rv-${Date.now()}`;

    reportAdEvent({ placementKey: 'shorts_feed_rewarded_card', adType: 'REWARDED', eventType: 'REQUESTED', screen: 'SHORTS', sessionId });

    const preloadedAd = preloadedRewardedReadyRef.current ? preloadedRewardedRef.current : null;
    preloadedRewardedRef.current = null;
    preloadedRewardedReadyRef.current = false;

    const cfg = {
      placementKey: 'shorts_feed_rewarded_card',
      adType: 'REWARDED' as const,
      sessionId,
      adCardId,
      coins: rewardedCoins,
      repreload: preloadRewardedVideoAd,
    };
    if (preloadedAd) {
      runShortsAd(preloadedAd, true, cfg);
    } else {
      buildRewardedAd('rewarded', adUnitVideo, 'REWARDED', deviceId).then((ad) => (ad ? runShortsAd(ad, false, cfg) : failNoAd(cfg)));
    }
  };

  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    if (viewableItems.length > 0 && viewableItems[0].index !== null) {
      const index = viewableItems[0].index;
      if (index !== prevActiveRef.current) {
        // Mute+pause the outgoing video directly via its imperative handle,
        // right here, before anything else — don't wait for the prop-driven
        // effect on that item to catch up. If the newly-active item's WebView
        // is a cold mount (expensive), it can hog the JS thread long enough
        // that the outgoing item's own effect is delayed, and its audio kept
        // playing the whole time. This call doesn't depend on a re-render.
        const outgoingItem = items[prevActiveRef.current];
        if (outgoingItem) {
          itemHandlesRef.current.get(outgoingItem.id)?.pauseAndMute();

          // Report measured dwell time for the short we're leaving. The
          // server clamps and rate-limits this per video (see
          // shortsController.reportWatchTime); it's the validated counterpart
          // to the trackEvent counter below, which the client can inflate.
          if (outgoingItem.type === 'NORMAL') {
            const watchSeconds = (Date.now() - activeSinceRef.current) / 1000;
            void reportShortWatch(outgoingItem.id, watchSeconds);
          }
        }
        activeSinceRef.current = Date.now();
        triggerHaptic('selection', 'haptics_navigation');
        trackEvent('SHORTS_WATCHED', 1);
        prevActiveRef.current = index;
        // Track seen video IDs for exclusion on next fetch
        const viewedItem = items[index];
        if (viewedItem && viewedItem.type === 'NORMAL') {
          seenVideoIds.current.add(viewedItem.id);
        }
      }
      setActiveIndex(index);
      if (index >= items.length - 3) {
        loadData(true);
      }
    }
  }, [items.length, cursor, fetchingMore]);

  // Handle interstitial triggers safely only on scroll end
  // Rewarded-interstitial intro. AdMob requires an intro screen that states
  // the reward and lets the user opt out *before* a rewarded interstitial
  // starts; this card used to launch the ad automatically 300ms after the
  // scroll settled. Now: a REWARD_INTRO_SECONDS countdown with a Skip button,
  // and the ad starts only if the user is still on the card when it ends.
  const REWARD_INTRO_SECONDS = 5;
  const [introFor, setIntroFor] = useState<string | null>(null);
  const [introSeconds, setIntroSeconds] = useState(0);

  // Latest handlers for renderItem/timers, which would otherwise capture the
  // closures (deviceId, unit ids) from whenever they were created.
  const interstitialTriggerRef = useRef(handleInterstitialTrigger);
  interstitialTriggerRef.current = handleInterstitialTrigger;
  const videoOptInTriggerRef = useRef(handleVideoOptInTrigger);
  videoOptInTriggerRef.current = handleVideoOptInTrigger;

  const onMomentumScrollEnd = useCallback(() => {
    isScrollingRef.current = false;
    const activeItem = items[activeIndex];
    if (activeItem?.type === 'REWARDED_INTERSTITIAL_TRIGGER' && introFor !== activeItem.id) {
      setIntroFor(activeItem.id);
      setIntroSeconds(REWARD_INTRO_SECONDS);
    }
  }, [activeIndex, items, introFor]);

  // Leaving the card cancels the intro.
  useEffect(() => {
    if (introFor && items[activeIndex]?.id !== introFor) setIntroFor(null);
  }, [activeIndex, items, introFor]);

  useEffect(() => {
    if (!introFor) return;
    if (introSeconds > 0) {
      const t = setTimeout(() => setIntroSeconds((n) => n - 1), 1000);
      return () => clearTimeout(t);
    }
    const id = introFor;
    setIntroFor(null);
    if (items[activeIndex]?.id === id) interstitialTriggerRef.current(id);
    return undefined;
  }, [introFor, introSeconds, activeIndex, items]);

  const skipRewardIntro = useCallback((adCardId: string) => {
    setIntroFor(null);
    setShatteringAdId(adCardId);
  }, []);

  const viewabilityConfig = useMemo(() => ({ itemVisiblePercentThreshold: 60 }), []);
  const getItemLayout = useCallback((_: unknown, index: number) => ({
    length: feedHeight, offset: feedHeight * index, index,
  }), [feedHeight]);

  const renderItem = useCallback(({ item, index }: { item: ShortData; index: number }) => {
    // Screen keeps its FlatList/scroll position mounted when the user switches
    // tabs (avoids a full reload on return), but gating isActive/isPreload on
    // isFocused unmounts every item's WebView while backgrounded so no video
    // keeps decoding/playing audio behind another tab.
    const isActive = isFocused && index === activeIndex;
    // isPreload mounts a REAL YouTube iframe WebView (DNS/TLS connect, the
    // iframe API script, the embedded player's own DOM) — that's expensive
    // to create, not just to stream. Mounting 5+ of these concurrently (an
    // earlier version of this code did) was the actual cause of multi-second
    // "VirtualizedList slow to update" stalls in production — the mounting
    // cost compounds with each extra preload slot faster than the buffering
    // benefit grows. 1 behind + 2 ahead is the practical ceiling: enough
    // lead time to matter, without overloading the JS thread.
    const distance = index - activeIndex;
    const isPreload = isFocused && !isActive && distance >= -1 && distance <= 2
      && (!LOW_MEMORY_DEVICE || distance === 1);
    // Only the immediate next video (distance 1) is left muted+PLAYING to
    // actively buffer; distance 2 sits mounted-but-paused at the start —
    // ready to take over as "immediate next" without a cold mount once
    // distance 1 is watched, but not burning bandwidth/battery until then,
    // and not drifting away from position 0 while it waits (see ShortItem's
    // playback effect for why that drift matters).
    const preloadAhead = isPreload && distance === 1;
    // When the tab isn't focused, isActive/isPreload both go false above —
    // unmounting every WebView, including the one for the video the user
    // was actually watching. That's fine for the rest of the preload
    // window, but it meant returning to Shorts always cold-booted a brand
    // new YouTube iframe for the current video (DNS/TLS, iframe API script,
    // embedded player DOM all over again) even though nothing about it
    // needed to change. Keep just that one slot's WebView mounted — falls
    // through to ShortItem's existing "not active, not preloadAhead" branch
    // (muted + paused), so it costs nothing extra to implement and doesn't
    // reintroduce a multi-WebView background cost.
    const keepWarm = !isFocused && distance === 0;

    return (
      <ShatterWrapper
        isShattered={shatteringAdId === item.id}
        onAnimationComplete={() => {
          setItems(prev => prev.filter(i => i.id !== item.id));
          if (shatteringAdId === item.id) setShatteringAdId(null);
        }}
        width={windowWidth}
        height={feedHeight}
        glassColor="#1A1A2E"
      >
        <View style={{ width: windowWidth, height: feedHeight }}>
          <ShortItem
            ref={(handle) => {
              if (handle) itemHandlesRef.current.set(item.id, handle);
              else itemHandlesRef.current.delete(item.id);
            }}
            data={item}
            isActive={isActive}
            isPreload={isPreload || keepWarm}
            preloadAhead={preloadAhead}
            playerHeight={feedHeight}
            playerWidth={windowWidth}
          />
          {item.type === 'REWARDED_INTERSTITIAL_TRIGGER' && isActive && introFor === item.id && (
            <View style={[StyleSheet.absoluteFill, styles.introOverlay]} pointerEvents="box-none">
              <Text style={styles.introTitle}>Reward break</Text>
              <Text style={styles.introBody}>
                Watch a short ad to earn {useConfigStore.getState().adRewardRules['REWARDED_INTERSTITIAL']?.coinsAwarded ?? 50} VIB
              </Text>
              <Text style={styles.introCountdown}>Starts in {introSeconds}s</Text>
              <Pressable
                style={({ pressed }) => [styles.introSkip, pressed && { opacity: 0.7 }]}
                onPress={() => skipRewardIntro(item.id)}
                accessibilityRole="button"
                accessibilityLabel="Skip reward ad"
              >
                <Text style={styles.introSkipText}>Skip</Text>
              </Pressable>
            </View>
          )}
          {item.type === 'REWARDED_VIDEO_CARD' && isActive && (
            <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 120 }]} pointerEvents="box-none">
              <Animated.View style={{ transform: [{ scale: optInScale }] }}>
                <Pressable
                  style={[styles.optInButton, (uiLocked || loadingAdId === item.id || shatteringAdId === item.id) && { opacity: 0.5, backgroundColor: '#333' }]}
                  onPress={() => videoOptInTriggerRef.current(item.id)}
                  onPressIn={onOptInPressIn}
                  onPressOut={onOptInPressOut}
                  // Locked while the card animates out after its ad, so a
                  // second tap can't replay the ad.
                  disabled={uiLocked || isAdPlaying || loadingAdId === item.id || shatteringAdId === item.id}
                >
                  {loadingAdId === item.id ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <ActivityIndicator size="small" color="#FFD700" />
                      <Text style={[styles.optInText, { color: '#FFD700' }]}>Loading Ad...</Text>
                    </View>
                  ) : (
                    <Text style={styles.optInText}>Watch & Earn {item.coins} <VIBIcon size={18} style={{ transform: [{ translateY: 3 }] }} /></Text>
                  )}
                </Pressable>
              </Animated.View>
            </View>
          )}
        </View>
      </ShatterWrapper>
    );
  }, [activeIndex, feedHeight, uiLocked, isAdPlaying, isFocused, loadingAdId, shatteringAdId, introFor, introSeconds, skipRewardIntro]);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={{ width: windowWidth, height: feedHeight }}>
        {isLoading ? (
          <ShortsFeedShimmer width={windowWidth} height={feedHeight} />
        ) : items.length === 0 ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: 'rgba(255,255,255,0.5)', marginBottom: 20 }}>No videos available.</Text>
            <Pressable
              style={({ pressed }) => [styles.optInButton, pressed && { opacity: 0.75 }]}
              onPress={() => loadData()}
            >
              <Text style={styles.optInText}>Retry</Text>
            </Pressable>
          </View>
        ) : (
          <FlatList
            ref={flatListRef}
            data={items}
            renderItem={renderItem}
            keyExtractor={(item) => item.id}
            extraData={`${activeIndex}_${uiLocked}_${items[activeIndex]?.type}_${isFocused}_${isAdPlaying}_${loadingAdId}_${shatteringAdId}_${introFor}_${introSeconds}`}
            scrollEnabled={items[activeIndex]?.type !== 'REWARDED_INTERSTITIAL_TRIGGER'}
            pagingEnabled
            showsVerticalScrollIndicator={false}
            onViewableItemsChanged={onViewableItemsChanged}
            viewabilityConfig={viewabilityConfig}
            onScrollBeginDrag={() => {
              isScrollingRef.current = true;
              // Silence the currently-active video the instant a drag
              // starts, rather than waiting for onViewableItemsChanged to
              // decide a new video is active — during a fast multi-page
              // fling that can take a while to fire (or only fire once,
              // for the final settled page), which is why the old video
              // kept audibly playing for the whole gesture. Whatever the
              // user lands on gets unmuted/resumed normally once the scroll
              // settles and activeIndex updates.
              const current = items[activeIndex];
              if (current) itemHandlesRef.current.get(current.id)?.pauseAndMute();
            }}
            onMomentumScrollEnd={onMomentumScrollEnd}
            initialNumToRender={5}
            windowSize={7}
            maxToRenderPerBatch={3}
            updateCellsBatchingPeriod={50}
            removeClippedSubviews={Platform.OS === 'android'}
            getItemLayout={getItemLayout}
            style={{ flex: 1 }}
          />
        )}
      </View>
      <CoinRain visible={coinRain.visible} amount={coinRain.amount} onComplete={() => setCoinRain({ visible: false, amount: 0 })} />
    </View>
  );
});

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  optInButton: {
    backgroundColor: '#FFD700', paddingVertical: 16, paddingHorizontal: 40, borderRadius: 28,
    shadowColor: '#FFD700', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.3, shadowRadius: 8, elevation: 8,
  },
  optInText: { color: '#000', fontSize: 18, fontWeight: 'bold' },
  introOverlay: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.85)', padding: 32 },
  introTitle: { color: '#FFF', fontSize: 26, fontWeight: 'bold', marginBottom: 12 },
  introBody: { color: '#FFD700', fontSize: 18, textAlign: 'center', marginBottom: 20 },
  introCountdown: { color: 'rgba(255,255,255,0.7)', fontSize: 15, marginBottom: 28 },
  introSkip: { paddingVertical: 12, paddingHorizontal: 36, borderRadius: 24, borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)' },
  introSkipText: { color: '#FFF', fontSize: 16, fontWeight: '600' },
});
