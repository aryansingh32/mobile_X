import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import React, { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { Animated, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View, KeyboardAvoidingView, Platform, Modal } from 'react-native';
import { COLORS, MOTION } from '../constants/theme';
import { AuroraBackdrop, useFloatLoop } from '../components/ui/depth';
import { Image } from 'expo-image';
import { useAppStore } from '../store/useAppStore';
import { useConfigStore } from '../store/useConfigStore';
import { getTabBarClearance } from '../components/BottomNavBar';
import AnimatedProgressBar from '../components/ui/AnimatedProgressBar';
import CoinCounter from '../components/ui/CoinCounter';
import RewardCard from '../components/ui/RewardCard';
import CoinRain from '../components/ui/CoinRain';
import { getCatalog, getHistory, getSuggestions, postSuggestion, requestWithdrawal, getMyWithdrawals } from '../api/wallet';
import { getProfile } from '../api/user';
import { Coins, Gift, IndianRupee, Send, ShoppingBag, BadgeInfo, ArrowRight } from 'lucide-react-native';
import { useContent } from '../hooks/useContent';
import RedemptionSuccessScreen from './RedemptionSuccessScreen';
import { useToast } from '../components/ui/Toast';
import { VIBIcon } from '../components/ui/VIBIcon';
import { RewardedAdEventType, AdEventType, TestIds } from 'react-native-google-mobile-ads';
import { buildRewardedAd, preloadRewardedAd as preloadRewarded, AD_LOAD_TIMEOUT_MS } from '../utils/rewardedAd';
import { loadAdWhenReady } from '../utils/adSdk';
import { applyServerBalance, scheduleBalanceResync } from '../utils/rewardSync';
import { useAdPlacement, isAdPenalized, getAdPenaltyRemainingSeconds } from '../hooks/useAdPlacement';
import { useAdUnitId } from '../hooks/useAdUnitId';
import { reportAdEvent } from '../api/config';
import { reportAdEventWithPenaltyCheck, formatAdPenaltyMessage } from '../utils/adFarmingGuard';
import { getDeviceId } from '../utils/deviceSafety';
import { fetchCached, invalidateCached, peekCached } from '../utils/requestCache';
import { Shimmer } from '../components/ui/Shimmer';

// Extracted + memoized so WalletScreen re-renders that have nothing to do
// with the catalog (ad-loading flags, form fields in the redemption sheet,
// suggestion text, etc.) don't force every card in the grid to re-render —
// the ScrollView here isn't virtualized, so this is the only lever available.
const WalletCatalogCardImpl = ({
  item,
  coinBalance,
  coinToInrRate,
  onSelect,
}: {
  item: any;
  coinBalance: number;
  coinToInrRate: number;
  onSelect: (item: any) => void;
}) => {
  const canAfford = coinBalance >= item.coinCost;
  const soldOut = Boolean(item.soldOut);
  const cashValue = (item.coinCost * coinToInrRate).toFixed(2);
  const shortfall = item.coinCost - coinBalance;
  const lowStock = !soldOut && item.availableStock !== -1 && item.availableStock <= 5;
  return (
    <TouchableOpacity
      style={[styles.catalogCard, (!canAfford || soldOut) && styles.catalogCardDisabled]}
      onPress={() => canAfford && !soldOut && onSelect(item)}
      activeOpacity={0.85}
    >
      <View style={styles.itemTypeBadge}>
        {item.type === 'UPI' ? <IndianRupee size={16} color="#FFF" /> : <Gift size={16} color="#FFF" />}
      </View>
      {item.imageUrl ? (
        <Image
          source={{ uri: item.imageUrl }}
          style={styles.itemImage}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={200}
          priority="low"
        />
      ) : (
        <View style={styles.itemImagePlaceholder}>
          <ShoppingBag size={28} color="rgba(255,255,255,0.2)" />
        </View>
      )}
      <Text style={styles.itemName}>{item.name}</Text>
      <Text style={styles.itemInr}>₹{item.inrValue}</Text>
      <Text style={[styles.stockText, (soldOut || lowStock) && styles.soldOutText]}>
        {soldOut ? 'Sold out' : item.availableStock === -1 ? 'Available' : lowStock ? `Only ${item.availableStock} left!` : `${item.availableStock} available`}
      </Text>
      <View style={styles.costRow}>
        <VIBIcon size={14} />
        <Text style={styles.costText}>{item.coinCost}</Text>
      </View>
      <Text style={styles.valueText}>≈ ₹{cashValue}</Text>
      {/* Only an affordable item gets the yellow call-to-action; otherwise it
          read as a tappable button that did nothing useful. */}
      <View style={[styles.redeemBtn, (soldOut || !canAfford) && styles.redeemBtnLocked]}>
        <Text style={[styles.redeemBtnText, (soldOut || !canAfford) && styles.redeemBtnLockedText]}>{soldOut ? 'Sold out' : canAfford ? 'Redeem' : `Earn ${shortfall} more`}</Text>
      </View>
    </TouchableOpacity>
  );
};
const WalletCatalogCard = React.memo(WalletCatalogCardImpl);

// Hoisted to module scope so AuroraBackdrop's React.memo actually holds —
// inline literals would be new objects on every WalletScreen render, and
// this screen re-renders on balance, ad-state and redemption-form changes.
const HERO_GRADIENT = ['#241B00', '#141008', COLORS.bg_card] as const;
const HERO_GRADIENT_STOPS = [0, 0.55, 1] as const;
const HERO_BLOBS = [
  { size: 300, color: COLORS.yellow, intensity: 0.07, top: -140, right: -90 },
  { size: 220, color: COLORS.orange, intensity: 0.05, top: 40, left: -110 },
];

export const WalletScreen = React.memo(({ isFocused = true }: { isFocused?: boolean }) => {
  const mountedRef = React.useRef(true);
  React.useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  // One id per redemption modal open, reused for every submit attempt of that
  // modal (including a stray double-tap that slips past the `submitting`
  // guard) so the backend can dedupe a duplicate withdrawal request instead
  // of debiting coins twice. A fresh modal open gets a fresh id.
  const withdrawalRequestIdRef = React.useRef<string | null>(null);

  const {
    coinBalance,
    setBalance,
    coinToInrRate,
    minWithdrawalCoins,
    setConfigValues,
    isAdPlaying,
    setAdPlaying,
    canWatchAd,
    incrementAdCount,
    updateBalance,
    trackEvent,
  } = useAppStore(useShallow(s => ({
    coinBalance: s.coinBalance,
    setBalance: s.setBalance,
    coinToInrRate: s.coinToInrRate,
    minWithdrawalCoins: s.minWithdrawalCoins,
    setConfigValues: s.setConfigValues,
    isAdPlaying: s.isAdPlaying,
    setAdPlaying: s.setAdPlaying,
    canWatchAd: s.canWatchAd,
    incrementAdCount: s.incrementAdCount,
    updateBalance: s.updateBalance,
    trackEvent: s.trackEvent,
  })));

  const [activeTab, setActiveTab] = useState<'catalog' | 'rewards' | 'history' | 'suggest'>('catalog');
  const [loading, setLoading] = useState(true);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [suggestionText, setSuggestionText] = useState('');
  const [suggestionSubmitting, setSuggestionSubmitting] = useState(false);
  const [history, setHistory] = useState<any[]>([]);
  const [rewards, setRewards] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [selectedItem, setSelectedItem] = useState<any | null>(null);
  const [destinationId, setDestinationId] = useState('');
  const [size, setSize] = useState('');
  const [color, setColor] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [successInfo, setSuccessInfo] = useState<{ itemName: string; coinsSpent: number; status: 'pending' | 'delivered'; code?: string; detail?: string } | null>(null);
  const { showToast } = useToast();

  const walletBalanceLabel = useContent('wallet.balance_label', 'Wallet balance');
  const walletRedeemTitle = useContent('wallet.redeem_title', 'Redeem Your VIB');

  // ── Rewarded-ad CTA ("Watch ad to earn coins") ──────────────────────────
  // Mirrors the preload/trigger pattern used by ShortsFeed's rewarded card
  // and HomeScreen's triggerHomeRewardedAd — same hooks, same ad-farming
  // guards (isAdPenalized/canWatchAd), same SSV-backed reward grant flow.
  const rewardedCoinAmount = useConfigStore(s => s.adRewardRules?.['REWARDED']?.coinsAwarded ?? 100);
  const walletAdCooldownSeconds = useConfigStore(s => s.adRewardRules?.['REWARDED']?.cooldownSeconds ?? 45);
  const { config: walletRewardPlacement } = useAdPlacement('wallet_rewarded_card');
  const walletRewardAdUnitId = useAdUnitId(walletRewardPlacement?.adUnitKey ?? 'REWARDED', TestIds.REWARDED);

  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [isWalletAdLoading, setIsWalletAdLoading] = useState(false);
  const [walletAdClaimed, setWalletAdClaimed] = useState(false);
  // Ticking seconds-remaining, surfaced as RewardCard's claimedSubtitle — a
  // dead "Claimed" button with no visible timer gave no reason to come back
  // and check; a live countdown turns the cooldown into an open loop instead.
  const [walletAdCooldownRemaining, setWalletAdCooldownRemaining] = useState(0);
  const [coinRain, setCoinRain] = useState({ visible: false, amount: 0 });
  const preloadedWalletAdRef = useRef<any>(null);
  const preloadedWalletAdReadyRef = useRef(false);
  const walletAdCooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const walletAdCooldownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    getDeviceId().then(setDeviceId).catch(() => {});
    return () => {
      if (walletAdCooldownTimerRef.current) clearTimeout(walletAdCooldownTimerRef.current);
      if (walletAdCooldownIntervalRef.current) clearInterval(walletAdCooldownIntervalRef.current);
    };
  }, []);

  const preloadWalletRewardedAd = () => {
    if (!walletRewardAdUnitId || !deviceId) return;
    preloadedWalletAdReadyRef.current = false;
    preloadRewarded({
      kind: 'rewarded',
      unitId: walletRewardAdUnitId,
      adType: 'REWARDED',
      deviceId,
      onReady: (ad) => {
        preloadedWalletAdRef.current = ad;
        preloadedWalletAdReadyRef.current = true;
      },
      onExpire: (ad) => {
        if (preloadedWalletAdRef.current === ad) {
          preloadedWalletAdRef.current = null;
          preloadedWalletAdReadyRef.current = false;
        }
      },
    });
  };

  useEffect(() => {
    if (deviceId && walletRewardAdUnitId) preloadWalletRewardedAd();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId, walletRewardAdUnitId]);

  const triggerWalletRewardedAd = () => {
    if (isAdPenalized()) {
      showToast(formatAdPenaltyMessage(getAdPenaltyRemainingSeconds()), 'info');
      return;
    }
    if (!walletRewardAdUnitId) {
      showToast('Ad not available, try again later.', 'info');
      return;
    }
    if (!canWatchAd()) {
      showToast("You've reached your daily ad limit. Come back tomorrow!", 'info');
      return;
    }
    if (isAdPlaying || isWalletAdLoading || walletAdClaimed) return;

    setIsWalletAdLoading(true);
    setAdPlaying(true);
    const sessionId = `wallet-reward-${Date.now()}`;
    reportAdEvent({
      placementKey: 'wallet_rewarded_card',
      adType: 'REWARDED',
      eventType: 'REQUESTED',
      screen: 'WALLET',
      sessionId,
    });

    const preloadedAd = preloadedWalletAdReadyRef.current ? preloadedWalletAdRef.current : null;
    preloadedWalletAdRef.current = null;
    preloadedWalletAdReadyRef.current = false;

    const run = (ad: any, wasPreloaded: boolean) => {
      let settled = false;
      let loadTimer: ReturnType<typeof setTimeout> | null = null;
      const clearLoadTimer = () => { if (loadTimer) { clearTimeout(loadTimer); loadTimer = null; } };

      const showAd = () => {
        clearLoadTimer();
        reportAdEvent({
          placementKey: 'wallet_rewarded_card',
          adType: 'REWARDED',
          eventType: 'LOADED',
          screen: 'WALLET',
          sessionId,
        });
        setIsWalletAdLoading(false);
        ad.show();
      };

      const fail = (error?: any) => {
        if (settled) return;
        settled = true;
        clearLoadTimer();
        reportAdEvent({
          placementKey: 'wallet_rewarded_card',
          adType: 'REWARDED',
          eventType: 'FAILED_TO_LOAD',
          screen: 'WALLET',
          sessionId,
          errorCode: error?.message,
        });
        setAdPlaying(false);
        setIsWalletAdLoading(false);
        showToast('Ad not available right now. Try again later.', 'info');
        u1(); u2(); u3(); u4();
        preloadWalletRewardedAd();
      };

      const u1 = ad.addAdEventListener(RewardedAdEventType.LOADED, showAd);
      const u2 = ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => {
        // SSV credits server-side; optimistic UI update, reconciled below.
        updateBalance(rewardedCoinAmount);
        incrementAdCount();
        // Balance changed server-side (pending SSV) — don't serve a stale cached
        // profile the next time this screen (re)fetches it.
        invalidateCached('wallet:profile');
        scheduleBalanceResync(rewardedCoinAmount);
        setCoinRain({ visible: true, amount: rewardedCoinAmount });
        setWalletAdClaimed(true);
        if (walletAdCooldownTimerRef.current) clearTimeout(walletAdCooldownTimerRef.current);
        if (walletAdCooldownIntervalRef.current) clearInterval(walletAdCooldownIntervalRef.current);
        setWalletAdCooldownRemaining(walletAdCooldownSeconds);
        walletAdCooldownIntervalRef.current = setInterval(() => {
          setWalletAdCooldownRemaining((seconds) => {
            if (seconds <= 1) {
              if (walletAdCooldownIntervalRef.current) clearInterval(walletAdCooldownIntervalRef.current);
              return 0;
            }
            return seconds - 1;
          });
        }, 1000);
        walletAdCooldownTimerRef.current = setTimeout(() => setWalletAdClaimed(false), walletAdCooldownSeconds * 1000);
        reportAdEvent({
          placementKey: 'wallet_rewarded_card',
          adType: 'REWARDED',
          eventType: 'EARNED_REWARD',
          screen: 'WALLET',
          sessionId,
        });
      });
      const u3 = ad.addAdEventListener(AdEventType.CLOSED, () => {
        settled = true;
        clearLoadTimer();
        reportAdEventWithPenaltyCheck({
          placementKey: 'wallet_rewarded_card',
          adType: 'REWARDED',
          eventType: 'DISMISSED',
          screen: 'WALLET',
          sessionId,
        });
        setAdPlaying(false);
        setIsWalletAdLoading(false);
        u1(); u2(); u3(); u4();
        preloadWalletRewardedAd();
      });
      const u4 = ad.addAdEventListener(AdEventType.ERROR, fail);

      if (wasPreloaded) {
        showAd();
      } else {
        loadTimer = setTimeout(() => fail(new Error('ad load timed out')), AD_LOAD_TIMEOUT_MS);
        loadAdWhenReady(ad, () => fail(new Error('ads unavailable')));
      }
    };

    const failNoAd = () => {
      reportAdEvent({
        placementKey: 'wallet_rewarded_card',
        adType: 'REWARDED',
        eventType: 'FAILED_TO_LOAD',
        screen: 'WALLET',
        sessionId,
        errorCode: 'ssv_token_unavailable',
      });
      setAdPlaying(false);
      setIsWalletAdLoading(false);
      showToast("Couldn't start the ad. Check your connection and try again.", 'info');
    };

    if (preloadedAd) {
      run(preloadedAd, true);
    } else {
      buildRewardedAd('rewarded', walletRewardAdUnitId, 'REWARDED', deviceId).then((ad) => (ad ? run(ad, false) : failNoAd()));
    }
  };

  const applyProfile = (profile: any) => {
    if (typeof profile?.coins === 'number') applyServerBalance(profile.coins);
    setConfigValues({
      coinToInrRate: profile?.coinToInrRate ?? profile?.config?.coin_to_inr_rate ?? coinToInrRate,
      minWithdrawalCoins: profile?.minWithdrawalCoins ?? profile?.config?.min_withdrawal_coins ?? minWithdrawalCoins,
      adRewardedCoins: profile?.config?.ad_rewarded_coins,
      adRewardedInterstitialCoins: profile?.config?.ad_rewarded_interstitial_coins,
      adRewardedDiscoverCoins: profile?.config?.ad_rewarded_discover_coins,
    });
  };

  const refreshWalletProfile = async () => {
    const profile = await fetchCached('wallet:profile', () => getProfile(), {
      ttlMs: 10_000,
      onStaleData: (p) => { if (mountedRef.current) applyProfile(p); },
    });
    if (mountedRef.current) applyProfile(profile);
  };

  // Profile and per-tab data have no dependency on each other — fetch both
  // concurrently instead of waterfalling (was: await profile, then await
  // tab data, doubling latency on every tab switch). Promise.allSettled so
  // one failing doesn't block the other from rendering.
  const loadData = async (mounted = true) => {
    try {
      if (!mounted) return;
      setError('');

      const profilePromise = fetchCached('wallet:profile', () => getProfile(), {
        ttlMs: 10_000,
        onStaleData: (p) => { if (mounted && mountedRef.current) applyProfile(p); },
      }).then((p) => { if (mounted && mountedRef.current) applyProfile(p); });

      let tabPromise: Promise<void>;
      if (activeTab === 'catalog') {
        tabPromise = fetchCached('wallet:catalog', () => getCatalog(), {
          ttlMs: 15_000,
          onStaleData: (data) => { if (mounted && mountedRef.current) setCatalog(data || []); },
        }).then((res) => { if (mounted && mountedRef.current) setCatalog(res || []); });
      } else if (activeTab === 'suggest') {
        tabPromise = fetchCached('wallet:suggestions', () => getSuggestions(), {
          ttlMs: 15_000,
          onStaleData: (data) => { if (mounted && mountedRef.current) setSuggestions(data || []); },
        }).then((res) => { if (mounted && mountedRef.current) setSuggestions(res || []); });
      } else if (activeTab === 'rewards') {
        tabPromise = fetchCached('wallet:withdrawals', () => getMyWithdrawals(), {
          ttlMs: 10_000,
          onStaleData: (data) => { if (mounted && mountedRef.current) setRewards(data?.data || []); },
        }).then((res) => { if (mounted && mountedRef.current) setRewards(res?.data || []); });
      } else {
        tabPromise = fetchCached('wallet:history', () => getHistory(), {
          ttlMs: 10_000,
          onStaleData: (data) => { if (mounted && mountedRef.current) setHistory(data?.data || []); },
        }).then((res) => { if (mounted && mountedRef.current) setHistory(res?.data || []); });
      }

      const results = await Promise.allSettled([profilePromise, tabPromise]);
      if (mounted && results.some(r => r.status === 'rejected')) {
        setError('Could not load wallet data.');
      }
    } catch (err) {
      console.error('Failed to load wallet data', err);
      if (mounted) setError('Could not load wallet data.');
    } finally {
      if (mounted) if (mountedRef.current) setLoading(false);
    }
  };

  const insets = useSafeAreaInsets();

  // Hero balance card had no mount-in animation at all — every other main
  // tab (Home, Discover, Shorts) does something on entry, Wallet just
  // popped in instantly despite showing the single most-checked number in
  // the app. One-shot fade + slide-up, runs once per screen mount (tab
  // switches remount this screen since App.tsx keeps tabs alive but this
  // component itself is fresh each time the store's cached data resolves).
  const heroFade = useRef(new Animated.Value(0)).current;
  const heroY = useRef(new Animated.Value(16)).current;
  useEffect(() => {
    Animated.parallel([
      Animated.timing(heroFade, { toValue: 1, duration: MOTION.base, useNativeDriver: true }),
      Animated.spring(heroY, { toValue: 0, useNativeDriver: true, ...MOTION.spring_soft }),
    ]).start();
  }, [heroFade, heroY]);

  // Shared scroll position driving the hero's depth layers and its
  // condense-on-scroll behaviour. Native-driven, so the parallax keeps up
  // with the finger even while the catalog list is doing work.
  const scrollY = useRef(new Animated.Value(0)).current;
  const onHeroScroll = useMemo(
    () => Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: true }),
    [scrollY],
  );

  // As the catalog scrolls up, the balance block gives way to the content
  // instead of holding a fixed third of the screen. Reads as the balance
  // "settling" rather than a panel being clipped.
  // Memoized so the hero's animated style keeps a stable identity across the
  // many re-renders this screen does (balance updates, ad-loading flags,
  // redemption form state) — otherwise every one of them rebuilds the
  // interpolation nodes and re-attaches them natively.
  const heroCondense = useMemo(() => {
    const HERO_CONDENSE = 120;
    return {
      opacity: scrollY.interpolate({
        inputRange: [0, HERO_CONDENSE * 0.8],
        outputRange: [1, 0.55],
        extrapolate: 'clamp',
      }),
      transform: [
        {
          scale: scrollY.interpolate({
            inputRange: [0, HERO_CONDENSE],
            outputRange: [1, 0.94],
            extrapolate: 'clamp',
          }),
        },
      ],
    };
  }, [scrollY]);

  // The balance is the single most-looked-at number in the app — give it a
  // slow idle drift so the hero is never perfectly still.
  const balanceFloat = useFloatLoop(4, 11000);

  useEffect(() => {
    let mounted = true;
    // Only show the loading state when this tab has never been fetched
    // before — otherwise switching between catalog/rewards/history/suggest
    // (or just returning to Wallet) re-flashed "Loading wallet..." every
    // time even though fetchCached below was about to hand back data
    // instantly. loadData() below still silently revalidates in the
    // background either way.
    const cacheKey = activeTab === 'catalog' ? 'wallet:catalog'
      : activeTab === 'suggest' ? 'wallet:suggestions'
      : activeTab === 'rewards' ? 'wallet:withdrawals'
      : 'wallet:history';
    const hasCachedTabData = peekCached(cacheKey) !== undefined;
    if (mountedRef.current && !hasCachedTabData) setLoading(true);
    else if (mountedRef.current) setLoading(false);
    loadData(mounted);
    return () => { mounted = false; };
  }, [activeTab]);

  // The tab stays mounted in the background, so coming back to it must
  // revalidate: coins credited server-side meanwhile (approved tasks,
  // affiliate purchases, ad rewards) otherwise never showed up here.
  const wasFocusedRef = useRef(isFocused);
  useEffect(() => {
    if (isFocused && !wasFocusedRef.current) loadData();
    wasFocusedRef.current = isFocused;
  }, [isFocused]);

  // useCallback so WalletCatalogCard (React.memo'd) can keep a stable
  // onSelect prop across re-renders instead of re-rendering every card.
  const openRedeemModal = useCallback((item: any) => {
    withdrawalRequestIdRef.current = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setSelectedItem(item);
  }, []);

  const handleRedeem = async () => {
    const isPhysical = selectedItem?.type === 'PHYSICAL';
    const isVoucher = selectedItem?.type === 'VOUCHER';
    
    if (isPhysical) {
        if (!deliveryAddress.trim() || !mobileNumber.trim()) {
            showToast('Enter your delivery address and mobile number.', 'error');
            return;
        }
    } else if (!isVoucher && !destinationId.trim()) {
      showToast('Enter the UPI ID, email, or account identifier for this reward.', 'error');
      return;
    }
    try {
      if (mountedRef.current) setSubmitting(true);
      const result = await requestWithdrawal({
        catalogItemId: selectedItem.id,
        destinationId: !isVoucher && !isPhysical ? destinationId.trim() : undefined,
        size: isPhysical ? size : undefined,
        color: isPhysical ? color : undefined,
        deliveryAddress: isPhysical ? deliveryAddress.trim() : undefined,
        mobileNumber: isPhysical ? mobileNumber.trim() : undefined,
        requestId: withdrawalRequestIdRef.current ?? undefined,
      });
      // Balance, catalog stock, and the rewards list are all now stale on
      // the server — invalidate so the next fetch of each isn't served
      // pre-redemption cached data.
      invalidateCached('wallet:profile');
      invalidateCached('wallet:catalog');
      invalidateCached('wallet:withdrawals');
      await refreshWalletProfile();
      const itemName = selectedItem.name;
      const coinsSpent = selectedItem.coinCost;
      setSelectedItem(null);
      setDestinationId('');
      setSize('');
      setColor('');
      setDeliveryAddress('');
      setMobileNumber('');
      // "Big win" confirmation moment gets a full success screen instead of a
      // plain system alert — see RedemptionSuccessScreen.tsx.
      setSuccessInfo({
        itemName,
        coinsSpent,
        status: result.redemptionCode?.code ? 'delivered' : 'pending',
        code: result.redemptionCode?.code,
        detail: result.redemptionCode?.serialNumber ? `Serial: ${result.redemptionCode.serialNumber}` : undefined,
      });
      setActiveTab('rewards');
    } catch (err: any) {
      showToast(err?.response?.data?.error || 'Redemption failed — please try again.', 'error');
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const handleSuggest = async () => {
    if (!suggestionText.trim() || suggestionSubmitting) return;
    setSuggestionSubmitting(true);
    try {
      await postSuggestion(suggestionText);
      setSuggestionText('');
      invalidateCached('wallet:suggestions');
      loadData();
    } catch (err: any) {
      // Previously silent (console.error only) — a failed submit looked
      // identical to a successful one from the user's side: tap Send, and
      // nothing visibly happens either way.
      showToast(err?.response?.data?.error || 'Could not submit your suggestion — please try again.', 'error');
    } finally {
      if (mountedRef.current) setSuggestionSubmitting(false);
    }
  };

  const minInr = useMemo(() => (minWithdrawalCoins * coinToInrRate).toFixed(2), [minWithdrawalCoins, coinToInrRate]);
  const walletProgress = useMemo(() => Math.min(1, coinBalance / Math.max(1, minWithdrawalCoins)), [coinBalance, minWithdrawalCoins]);

  const renderTabs = () => (
    <View style={styles.tabContainer}>
      {(['catalog', 'rewards', 'history', 'suggest'] as const).map((tab) => (
        <TouchableOpacity
          key={tab}
          style={[styles.tab, activeTab === tab && styles.activeTab]}
          onPress={() => setActiveTab(tab)}
        >
          <Text style={[styles.tabText, activeTab === tab && styles.activeTabText]}>
            {tab.charAt(0).toUpperCase() + tab.slice(1)}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.container}>
      {/* Keeps the pinned tab row clear of the status bar. */}
      <View style={{ height: insets.top, backgroundColor: '#0A0A0A' }} />
      {/* One scroll for the whole page with the tab row pinned. The balance
          block and sponsored card used to be fixed above a separate list,
          leaving the catalog well under half the screen on a phone. */}
      <Animated.ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: getTabBarClearance(insets.bottom) }}
        stickyHeaderIndices={[1]}
        showsVerticalScrollIndicator={false}
        onScroll={onHeroScroll}
        scrollEventThrottle={16}
      >
      <Animated.View style={[styles.hero, { paddingTop: 16, opacity: heroFade, transform: [{ translateY: heroY }] }]}>
        {/* depth-0 / depth-1 — the atmosphere plate. This hero used to be a
            solid #161616 rectangle with a hairline border; the gradient and
            the two off-canvas glow blobs give the balance something to sit
            "in front of" instead of on top of. */}
        <AuroraBackdrop
          colors={HERO_GRADIENT}
          locations={HERO_GRADIENT_STOPS}
          scrollY={scrollY}
          blobs={HERO_BLOBS}
        />

        {/* depth-4 — the content itself, condensing as the page scrolls. */}
        <Animated.View style={heroCondense}>
          <View style={styles.heroHeader}>
            <Animated.View style={balanceFloat}>
              <Text style={styles.label}>{walletBalanceLabel}</Text>
              <CoinCounter value={coinBalance} size="hero" />
            </Animated.View>
            <View style={styles.inrPill}>
              <IndianRupee size={16} color="#FFD700" />
              <Text style={styles.inrPillText}>₹{(coinBalance * coinToInrRate).toFixed(2)}</Text>
            </View>
          </View>
        </Animated.View>
        <View style={styles.thresholdCard}>
          <View style={styles.thresholdRow}>
            <Text style={styles.thresholdLabel}>Minimum redemption</Text>
            <View style={{flexDirection: 'row', alignItems: 'center'}}>
              <Text style={styles.thresholdValue}>{minWithdrawalCoins} </Text>
              <VIBIcon size={14} animated />
            </View>
          </View>
          <Text style={styles.thresholdSub}>₹{minInr} at the current exchange rate</Text>
          <View style={{ marginTop: 14 }}>
            <AnimatedProgressBar progress={walletProgress} height={8} showPercentage />
          </View>
        </View>

        {/* Admin can switch this placement off in Ad Placements. */}
        {walletRewardAdUnitId && walletRewardPlacement?.enabled !== false ? (
          <View style={{ marginTop: 14 }}>
            <RewardCard
              coins={rewardedCoinAmount}
              onWatch={triggerWalletRewardedAd}
              claimed={walletAdClaimed}
              claimedSubtitle={walletAdCooldownRemaining > 0 ? `Next reward in ${walletAdCooldownRemaining}s` : undefined}
              duration={isWalletAdLoading ? 'Loading ad…' : '~30 seconds'}
            />
          </View>
        ) : null}
      </Animated.View>

      {/* Plain wrapper: ScrollView's sticky-header container lays out its
          direct child, and the row of tabs collapsed into a column. */}
      <View style={{ backgroundColor: '#0A0A0A' }}>{renderTabs()}</View>

      <View style={styles.content}>
        {error ? (
          <TouchableOpacity style={styles.errorCard} onPress={() => loadData()}>
            <Text style={styles.errorText}>{error} Tap to retry.</Text>
          </TouchableOpacity>
        ) : null}
        {loading ? (
          <View style={styles.grid}>
            {[1, 2, 3, 4].map((i) => (
              <View key={`wallet-shimmer-${i}`} style={styles.catalogCard}>
                <Shimmer width="100%" height={90} borderRadius={12} style={{ marginBottom: 10 }} />
                <Shimmer width="70%" height={14} borderRadius={4} style={{ marginBottom: 6 }} />
                <Shimmer width="40%" height={12} borderRadius={4} />
              </View>
            ))}
          </View>
        ) : activeTab === 'catalog' ? (
          <View>
            <Text style={styles.sectionTitle}>{walletRedeemTitle}</Text>
            {catalog.length === 0 ? (
              <Text style={styles.emptyText}>Coming soon — check back later!</Text>
            ) : (
              <View style={styles.grid}>
                {catalog.map(item => (
                  <WalletCatalogCard
                    key={item.id}
                    item={item}
                    coinBalance={coinBalance}
                    coinToInrRate={coinToInrRate}
                    onSelect={openRedeemModal}
                  />
                ))}
              </View>
            )}
          </View>
        
        ) : activeTab === 'rewards' ? (
          <View>
            <Text style={styles.sectionTitle}>My Rewards</Text>
            {rewards.length === 0 ? (
              <Text style={styles.emptyText}>You haven't redeemed anything yet.</Text>
            ) : rewards.map(entry => (
              <View key={entry.id} style={styles.historyCard}>
                {entry.catalogCode?.catalogItem?.imageUrl ? (
                  <Image
                    source={{ uri: entry.catalogCode.catalogItem.imageUrl }}
                    style={{ width: 40, height: 40, borderRadius: 8, marginRight: 12 }}
                    contentFit="cover"
                    cachePolicy="memory-disk"
                    transition={200}
                    priority="low"
                  />
                ) : (
                  <View style={{ width: 40, height: 40, borderRadius: 8, backgroundColor: '#1E1E1E', marginRight: 12, alignItems: 'center', justifyContent: 'center' }}>
                    <Gift size={20} color="rgba(255,255,255,0.4)" />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.historySource}>{entry.catalogCode?.catalogItem?.name || 'Reward'}</Text>
                  <Text style={styles.historyDate}>{new Date(entry.requestedAt).toLocaleString()}</Text>
                  {entry.status === 'APPROVED' && entry.catalogCode?.code && (
                    <Text style={{ color: '#FFD700', fontSize: 13, marginTop: 4, fontWeight: 'bold' }}>Code: {entry.catalogCode.code}</Text>
                  )}
                  {entry.trackingId && (
                    <Text style={{ color: '#4CAF50', fontSize: 13, marginTop: 4 }}>Track: {entry.trackingId}</Text>
                  )}
                </View>
                <View style={[styles.statusBadge, { backgroundColor: entry.status === 'APPROVED' || entry.status === 'SHIPPED' || entry.status === 'DELIVERED' ? '#4CAF50' : entry.status === 'REJECTED' ? '#FF6B6B' : '#2A2A2A' }]}>
                   <Text style={styles.statusText}>{entry.status}</Text>
                </View>
              </View>
            ))}
          </View>
        ) : activeTab === 'suggest' ? (
          <View>
            <Text style={styles.sectionTitle}>What reward would you like to see?</Text>
            <View style={styles.suggestInputBox}>
              <TextInput
                style={styles.input}
                placeholder="E.g., Netflix Gift Card, Amazon Pay..."
                placeholderTextColor="rgba(255,255,255,0.4)"
                value={suggestionText}
                onChangeText={setSuggestionText}
                maxLength={200}
              />
              <TouchableOpacity
                style={[styles.sendBtn, suggestionSubmitting && { opacity: 0.5 }]}
                onPress={handleSuggest}
                disabled={suggestionSubmitting}
              >
                <Send size={20} color="#000" />
              </TouchableOpacity>
            </View>
            <Text style={styles.sectionTitle}>Your Suggestions</Text>
            {suggestions.length === 0 ? <Text style={styles.emptyText}>You have not submitted any suggestions yet.</Text> : null}
            {suggestions.map((s, idx) => (
              <View key={idx} style={styles.suggestionCard}>
                <Text style={styles.suggestionText}>{s.message}</Text>
                <View style={[styles.statusBadge, { backgroundColor: s.status === 'ADDED' ? '#4CAF50' : '#2A2A2A' }]}>
                  <Text style={styles.statusText}>{s.status}</Text>
                </View>
              </View>
            ))}
          </View>
        ) : (
          <View>
            <Text style={styles.sectionTitle}>Transaction History</Text>
            {history.length === 0 ? (
              <Text style={styles.emptyText}>No wallet activity yet.</Text>
            ) : history.map(entry => (
              <View key={entry.id} style={styles.historyCard}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.historySource}>{String(entry.source).replaceAll('_', ' ')}</Text>
                  <Text style={styles.historyDate}>{new Date(entry.timestamp).toLocaleString()}</Text>
                </View>
                <Text style={[styles.historyAmount, entry.amount < 0 && styles.historyDebit]}>
                  {entry.amount > 0 ? '+' : ''}{entry.amount}
                </Text>
              </View>
            ))}
          </View>
        )}
        <View style={{ height: 100 }} />
      </View>
      </Animated.ScrollView>

      {/* A Modal, not an in-screen overlay: the tab bar is rendered above
          this screen, so an absolute overlay sat underneath it and the
          Cancel/Confirm buttons were covered. */}
      <Modal
        visible={!!selectedItem}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => { if (!submitting) { setSelectedItem(null); setDestinationId(''); } }}
      >
      {selectedItem ? (
        // 'padding' on Android too: a Modal's window isn't resized for the
        // keyboard, which otherwise covered the whole sheet.
        <KeyboardAvoidingView behavior="padding" style={styles.redeemOverlay}>
          <View style={styles.redeemSheet}>
            <View style={styles.sheetTitleRow}>
              <View>
                <Text style={styles.sheetTitle}>Redeem {selectedItem.name}</Text>
                <View style={{flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap'}}>
                  <Text style={styles.redeemHelp}>Every redemption is reviewed before it's sent.</Text>
                </View>
              </View>
              <TouchableOpacity onPress={() => { setSelectedItem(null); setDestinationId(''); }} style={styles.closeBtn}>
                <XIcon />
              </TouchableOpacity>
            </View>
            {selectedItem.type === 'VOUCHER' ? (
              <View style={styles.instantCodeBox}>
                <Gift size={18} color="#FFD700" />
                <Text style={styles.instantCodeText}>A code will be issued instantly if available, or manually assigned.</Text>
              </View>
            ) : selectedItem.type === 'PHYSICAL' ? (
              <View>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <TextInput style={[styles.destinationInput, { flex: 1, marginBottom: 10 }]} placeholder="Size (e.g. M, L)" placeholderTextColor="rgba(255,255,255,0.4)" value={size} onChangeText={setSize} />
                  <TextInput style={[styles.destinationInput, { flex: 1, marginBottom: 10 }]} placeholder="Color" placeholderTextColor="rgba(255,255,255,0.4)" value={color} onChangeText={setColor} />
                </View>
                <TextInput style={[styles.destinationInput, { marginBottom: 10 }]} placeholder="Mobile Number" placeholderTextColor="rgba(255,255,255,0.4)" value={mobileNumber} onChangeText={setMobileNumber} keyboardType="phone-pad" />
                <TextInput style={[styles.destinationInput, { height: 80, textAlignVertical: 'top' }]} placeholder="Delivery Address" placeholderTextColor="rgba(255,255,255,0.4)" value={deliveryAddress} onChangeText={setDeliveryAddress} multiline />
              </View>
            ) : (
              <TextInput
                style={styles.destinationInput}
                placeholder={selectedItem.type === 'UPI' ? 'name@upi' : 'Email, address, or account ID'}
                placeholderTextColor="rgba(255,255,255,0.4)"
                value={destinationId}
                onChangeText={setDestinationId}
                autoCapitalize="none"
                autoCorrect={false}
              />
            )}
            <View style={styles.sheetActions}>
              <TouchableOpacity style={styles.cancelBtn} onPress={() => { setSelectedItem(null); setDestinationId(''); }} disabled={submitting}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.confirmBtn, submitting && styles.redeemBtnDisabled]} onPress={handleRedeem} disabled={submitting}>
                <View style={styles.confirmTextContainer}>
                  {submitting ? <Text style={styles.confirmText}>Submitting…</Text> : (
                    <View style={{flexDirection: 'row', alignItems: 'center'}}>
                      <Text style={{color: '#fff', fontSize: 16, fontWeight: '700'}}>Confirm {selectedItem.coinCost} </Text>
                      <VIBIcon size={14} />
                    </View>
                  )}
                </View>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      ) : null}
      </Modal>

      <Modal visible={!!successInfo} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setSuccessInfo(null)}>
        {successInfo ? (
          <RedemptionSuccessScreen
            itemName={successInfo.itemName}
            coinsSpent={successInfo.coinsSpent}
            detail={successInfo.detail}
            status={successInfo.status}
            code={successInfo.code}
            onDone={() => setSuccessInfo(null)}
          />
        ) : null}
      </Modal>

      <CoinRain
        visible={coinRain.visible}
        amount={coinRain.amount}
        onComplete={() => setCoinRain({ visible: false, amount: 0 })}
      />
    </KeyboardAvoidingView>
  );
});

const XIcon = () => <Text style={{ color: '#FFF', fontSize: 20, fontWeight: '900' }}>×</Text>;

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0A0A' },
  hero: {
    paddingHorizontal: 16,
    paddingBottom: 16,
    backgroundColor: '#161616',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
  },
  heroHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  label: { color: 'rgba(255,255,255,0.55)', fontSize: 13, marginBottom: 6 },
  inrPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,215,0,0.2)',
    backgroundColor: 'rgba(255,215,0,0.08)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 10,
  },
  inrPillText: { color: '#FFD700', fontSize: 13, fontWeight: '800' },
  thresholdCard: {
    marginTop: 16,
    borderRadius: 20,
    backgroundColor: '#1E1E1E',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    padding: 16,
  },
  thresholdRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  thresholdLabel: { color: 'rgba(255,255,255,0.55)', fontSize: 12 },
  thresholdValue: { color: '#FFF', fontSize: 14, fontWeight: '800' },
  thresholdSub: { color: 'rgba(255,255,255,0.45)', fontSize: 12, marginTop: 6 },
  tabContainer: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingVertical: 12,
    backgroundColor: '#0A0A0A',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
  },
  tab: { paddingBottom: 8, flex: 1, alignItems: 'center' },
  activeTab: { borderBottomWidth: 2, borderBottomColor: '#FFD700' },
  tabText: { color: 'rgba(255,255,255,0.5)', fontSize: 15, fontWeight: '700' },
  activeTabText: { color: '#FFF' },
  content: { padding: 16 },
  sectionTitle: { color: '#FFF', fontSize: 18, fontWeight: '800', marginBottom: 16 },
  emptyText: { color: 'rgba(255,255,255,0.5)', textAlign: 'center', marginTop: 20 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  catalogCard: {
    width: '48%',
    backgroundColor: '#161616',
    borderRadius: 16,
    padding: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  catalogCardDisabled: { opacity: 0.55 },
  itemTypeBadge: {
    position: 'absolute',
    top: 8,
    left: 8,
    backgroundColor: '#FF4D1A',
    padding: 6,
    borderRadius: 12,
    zIndex: 1,
  },
  itemImagePlaceholder: {
    height: 80,
    backgroundColor: '#1E1E1E',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  itemImage: {
    height: 80,
    borderRadius: 10,
    marginBottom: 12,
    backgroundColor: '#1E1E1E',
  },
  itemName: { color: '#FFF', fontSize: 14, fontWeight: '800', marginBottom: 4 },
  itemInr: { color: '#4CAF50', fontSize: 12, marginBottom: 8 },
  stockText: { color: 'rgba(255,255,255,0.55)', fontSize: 11, marginBottom: 8 },
  soldOutText: { color: '#FF6B6B', fontWeight: '800' },
  costRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  costText: { color: '#FFD700', fontSize: 14, fontWeight: '800', marginLeft: 4 },
  valueText: { color: 'rgba(255,255,255,0.5)', fontSize: 11, marginBottom: 12 },
  redeemBtn: {
    backgroundColor: '#FFD700',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginBottom: 8,
  },
  confirmTextContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  redeemBtnDisabled: {
    opacity: 0.6,
    backgroundColor: '#333',
  },
  redeemBtnText: { color: '#000', fontWeight: '900', fontSize: 13 },
  redeemBtnLocked: { backgroundColor: 'transparent', borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' },
  redeemBtnLockedText: { color: 'rgba(255,255,255,0.6)', fontWeight: '700' },
  suggestInputBox: {
    flexDirection: 'row',
    backgroundColor: '#161616',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    marginBottom: 24,
    padding: 4,
  },
  input: { flex: 1, color: '#FFF', paddingHorizontal: 12, fontSize: 14 },
  sendBtn: { backgroundColor: '#FFD700', padding: 12, borderRadius: 8 },
  suggestionCard: {
    backgroundColor: '#161616',
    padding: 16,
    borderRadius: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  suggestionText: { color: '#FFF', flex: 1, marginRight: 16 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  statusText: { color: '#FFF', fontSize: 10, fontWeight: 'bold' },
  errorCard: { backgroundColor: 'rgba(255,77,26,0.12)', borderColor: '#FF4D1A', borderWidth: 1, borderRadius: 10, padding: 12, marginBottom: 16 },
  errorText: { color: '#FFF', textAlign: 'center' },
  historyCard: { backgroundColor: '#161616', borderRadius: 12, padding: 16, flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  historySource: { color: '#FFF', fontWeight: '800', textTransform: 'capitalize' },
  historyDate: { color: 'rgba(255,255,255,0.5)', fontSize: 11, marginTop: 4 },
  historyAmount: { color: '#4CAF50', fontSize: 18, fontWeight: '900' },
  historyDebit: { color: '#FF6B6B' },
  redeemOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'flex-end', zIndex: 50 },
  redeemSheet: { backgroundColor: '#161616', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 40, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
  sheetTitleRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, marginBottom: 16 },
  sheetTitle: { color: '#FFF', fontSize: 18, fontWeight: '900', marginBottom: 4 },
  closeBtn: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1E1E1E' },
  redeemHelp: { color: 'rgba(255,255,255,0.6)', lineHeight: 20, fontSize: 13 },
  destinationInput: { backgroundColor: '#0A0A0A', color: '#FFF', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', borderRadius: 10, padding: 14, marginBottom: 20 },
  instantCodeBox: { flexDirection: 'row', gap: 10, alignItems: 'center', backgroundColor: 'rgba(255,215,0,0.08)', borderWidth: 1, borderColor: 'rgba(255,215,0,0.2)', borderRadius: 10, padding: 14, marginBottom: 20 },
  instantCodeText: { color: '#FFF', flex: 1, fontSize: 13, lineHeight: 18 },
  sheetActions: { flexDirection: 'row', gap: 12 },
  cancelBtn: { flex: 1, padding: 14, borderRadius: 10, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', alignItems: 'center' },
  cancelText: { color: '#FFF', fontWeight: '800' },
  confirmBtn: { flex: 2, padding: 14, borderRadius: 10, backgroundColor: '#FFD700', alignItems: 'center' },
  confirmText: { color: '#000', fontWeight: '900' },
});
