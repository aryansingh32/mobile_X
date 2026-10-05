import { useShallow } from 'zustand/react/shallow';
import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Linking, AppState, Animated } from 'react-native';
import { Image } from 'expo-image';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { Pause, Play, RotateCcw, Volume2, VolumeX, LogOut, Trophy, Clapperboard, Coins } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SystemBars } from 'react-native-edge-to-edge';
import * as ScreenOrientation from 'expo-screen-orientation';
import { AdEventType, InterstitialAd, RewardedAdEventType, TestIds } from 'react-native-google-mobile-ads';
import { loadAdWhenReady } from '../../utils/adSdk';
import { isAdPenalized, useAdPlacement } from '../../hooks/useAdPlacement';
import { useAdUnitId } from '../../hooks/useAdUnitId';
import { useAppStore } from '../../store/useAppStore';
import { levelFromXp, useGameStatsStore } from '../../store/useGameStatsStore';
import { reportAdEvent } from '../../api/config';
import { useConfigStore } from '../../store/useConfigStore';
import { AnyRewardedAd, preloadRewardedAd } from '../../utils/rewardedAd';
import { reportAdEventWithPenaltyCheck } from '../../utils/adFarmingGuard';
import { scheduleBalanceResync } from '../../utils/rewardSync';
import { getDeviceId } from '../../utils/deviceSafety';
import { Game, gameOrigin, gameUrl, thumbnailUrl } from '../../api/games';
import { GAMES_METADATA } from '../../api/games_metadata';
import { triggerHaptic } from '../../utils/haptics';

const GAME_EXIT_AD_TIMEOUT_MS = 4000;
// Let the player see the game's own result screen before an ad covers it.
const GAME_OVER_AD_DELAY_MS = 1200;
// The open interstitial only shows while the game is still starting up; an
// ad that loads later would interrupt play, so that chance is skipped.
const OPEN_AD_MAX_WAIT_MS = 6000;
const CONTINUE_AD_TYPE = 'REWARDED_GAME_CONTINUE';

// Session-wide (all games) counters for the open interstitial's "every Nth
// game opened" rule; the overlay remounts with its parent screen.
let gameOpensTotal = 0;
let gameOpensSinceOpenAd = 0;

type Props = {
  selectedGame: Game | null;
  onExit: () => void;
};

// Exposes the same ad-gated exit flow the in-app back arrow uses, so the
// Android hardware back button can trigger it too instead of a parent
// screen closing itself outright and skipping it — see handleBack below.
export interface GamePlayerOverlayHandle {
  handleBack: () => boolean;
}

type Toast = { id: number; title: string; detail?: string };

/** Message posted by games/sdk/reelgames.js. */
type GameMessage = {
  source?: string;
  type?: 'loaded' | 'ready' | 'gameover' | 'level' | 'error' | 'continue_offer';
  score?: number | null;
  level?: number | string | null;
};

const cmd = (name: string, arg?: boolean) =>
  `window.ReelGames && window.ReelGames._cmd(${JSON.stringify(name)}${arg === undefined ? '' : `, ${arg}`}); true;`;

export const GamePlayerOverlay = React.forwardRef<GamePlayerOverlayHandle, Props>(({ selectedGame, onExit }, ref) => {
  const insets = useSafeAreaInsets();
  const webRef = useRef<WebView>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastAnim = useRef(new Animated.Value(0)).current;
  const { isAdPlaying, setAdPlaying } = useAppStore(useShallow(s => ({ isAdPlaying: s.isAdPlaying, setAdPlaying: s.setAdPlaying })));
  const { muted, setMuted, xp, stats, recordGameOver, recordLevelComplete, recordOpen } = useGameStatsStore(useShallow(s => ({
    muted: s.muted,
    setMuted: s.setMuted,
    xp: s.xp,
    stats: selectedGame ? s.games[selectedGame.id] : undefined,
    recordGameOver: s.recordGameOver,
    recordLevelComplete: s.recordLevelComplete,
    recordOpen: s.recordOpen,
  })));

  const { config: gameCompletionPlacement, canShow, recordShown } = useAdPlacement('game_completion_interstitial');
  const gameCompletionAdUnitId = useAdUnitId(gameCompletionPlacement?.adUnitKey ?? 'GAME_COMPLETION', TestIds.INTERSTITIAL);
  const { config: gameOverPlacement, canShow: canShowGameOver, recordShown: recordGameOverShown } = useAdPlacement('game_over_interstitial');
  const gameOverAdUnitId = useAdUnitId(gameOverPlacement?.adUnitKey ?? 'GAME_COMPLETION', TestIds.INTERSTITIAL);
  const { config: openPlacement, canShow: canShowOpen, recordShown: recordOpenShown } = useAdPlacement('game_open_interstitial');
  const openAdUnitId = useAdUnitId(openPlacement?.adUnitKey ?? 'GAME_COMPLETION', TestIds.INTERSTITIAL);
  const continuePlacement = useConfigStore((s) => s.adPlacements.game_continue_rewarded);
  const continueAdUnitId = useAdUnitId(continuePlacement?.adUnitKey ?? CONTINUE_AD_TYPE, TestIds.REWARDED);
  const continueCoinsRule = useConfigStore((s) => s.adRewardRules[CONTINUE_AD_TYPE]);
  const gameSettings = useConfigStore((s) => s.gameSettings);
  const { canWatchAd, incrementAdCount, updateBalance } = useAppStore(useShallow((s) => ({
    canWatchAd: s.canWatchAd, incrementAdCount: s.incrementAdCount, updateBalance: s.updateBalance,
  })));
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [continueOffer, setContinueOffer] = useState<{ score: number | null; secondsLeft: number; watching: boolean } | null>(null);

  // Admin catalog value first; bundled metadata covers games cached before
  // the catalog carried orientation.
  const orientation = selectedGame ? (selectedGame.orientation ?? GAMES_METADATA[selectedGame.id]?.orientation ?? 'portrait') : 'portrait';
  const exitCountRef = useRef(0);
  // Guards against a rapid double-tap on the back button firing two
  // concurrent exit/ad flows: isAdPlaying only updates on the *next* render,
  // so two onPress calls in the same tick both see the stale (false) value.
  const exitInFlightRef = useRef(false);
  // Ad event listener unsubscribers for the in-flight exit flow, if any —
  // torn down on unmount so a late callback can't fire against a gone component.
  const unsubscribersRef = useRef<Array<() => void>>([]);
  const runStartRef = useRef(Date.now());
  const gameOversRef = useRef(0);
  const gameOversSinceAdRef = useRef(0);
  const gameOverAdRef = useRef<{ ad: InterstitialAd; loaded: boolean; unsubs: Array<() => void> } | null>(null);
  const menuOpenRef = useRef(false);
  menuOpenRef.current = menuOpen;
  const continueOfferRef = useRef(false);
  continueOfferRef.current = continueOffer !== null;
  // Bumped per opened game so late ad callbacks from a previous game are ignored.
  const sessionRef = useRef(0);
  const continueAdRef = useRef<AnyRewardedAd | null>(null);
  const continuesThisSessionRef = useRef(0);

  const send = useCallback((name: string, arg?: boolean) => {
    webRef.current?.injectJavaScript(cmd(name, arg));
  }, []);

  useEffect(() => {
    return () => {
      unsubscribersRef.current.forEach((unsub) => unsub());
      unsubscribersRef.current = [];
    };
  }, []);

  // Per-game session setup: this component stays mounted across selections
  // (callers toggle `selectedGame`), so reset everything when it changes.
  useEffect(() => {
    if (!selectedGame) return;
    setLoading(true);
    setLoadError(false);
    setMenuOpen(false);
    setToast(null);
    runStartRef.current = Date.now();
    gameOversRef.current = 0;
    gameOversSinceAdRef.current = 0;
    sessionRef.current += 1;
    continuesThisSessionRef.current = 0;
    setContinueOffer(null);
    recordOpen(selectedGame.id);

    ScreenOrientation.lockAsync(
      orientation === 'landscape' ? ScreenOrientation.OrientationLock.LANDSCAPE : ScreenOrientation.OrientationLock.PORTRAIT_UP,
    ).catch(() => undefined);
    return () => {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGame?.id]);

  // ---------------------------------------------------------------------------
  // Game-over interstitial: preloaded while playing so it can show instantly at
  // the natural break. Never waited on — if it isn't loaded, the moment passes.
  // ---------------------------------------------------------------------------
  const disposeGameOverAd = useCallback(() => {
    gameOverAdRef.current?.unsubs.forEach((u) => u());
    gameOverAdRef.current = null;
  }, []);

  const preloadGameOverAd = useCallback(() => {
    if (!gameOverAdUnitId || gameOverPlacement?.enabled === false || gameOverAdRef.current) return;
    const ad = InterstitialAd.createForAdRequest(gameOverAdUnitId);
    const entry = { ad, loaded: false, unsubs: [] as Array<() => void> };
    entry.unsubs.push(ad.addAdEventListener(AdEventType.LOADED, () => { entry.loaded = true; }));
    entry.unsubs.push(ad.addAdEventListener(AdEventType.ERROR, () => {
      if (gameOverAdRef.current === entry) disposeGameOverAd();
    }));
    gameOverAdRef.current = entry;
    loadAdWhenReady(ad, () => { if (gameOverAdRef.current === entry) disposeGameOverAd(); });
  }, [gameOverAdUnitId, gameOverPlacement?.enabled, disposeGameOverAd]);

  useEffect(() => {
    if (!selectedGame) return;
    preloadGameOverAd();
    return disposeGameOverAd;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGame?.id]);

  const maybeShowGameOverAd = useCallback(() => {
    const entry = gameOverAdRef.current;
    if (!entry?.loaded || isAdPenalized() || exitInFlightRef.current) return;
    if (useAppStore.getState().isAdPlaying) return;
    if (!canShowGameOver(gameOversSinceAdRef.current, gameOversRef.current)) return;

    const sessionId = `game-over-${Date.now()}`;
    gameOversSinceAdRef.current = 0;
    send('pause');
    setAdPlaying(true);
    const finish = () => {
      setAdPlaying(false);
      disposeGameOverAd();
      if (!menuOpenRef.current) send('resume');
      preloadGameOverAd();
    };
    entry.unsubs.push(entry.ad.addAdEventListener(AdEventType.CLOSED, () => {
      reportAdEvent({ placementKey: 'game_over_interstitial', adType: 'INTERSTITIAL', eventType: 'DISMISSED', screen: 'GAMES', sessionId });
      recordGameOverShown();
      finish();
    }));
    entry.unsubs.push(entry.ad.addAdEventListener(AdEventType.ERROR, finish));
    reportAdEvent({ placementKey: 'game_over_interstitial', adType: 'INTERSTITIAL', eventType: 'LOADED', screen: 'GAMES', sessionId });
    entry.ad.show().catch(finish);
  }, [canShowGameOver, recordGameOverShown, send, setAdPlaying, disposeGameOverAd, preloadGameOverAd]);

  // ---------------------------------------------------------------------------
  // Toasts (new best, XP, level up).
  // ---------------------------------------------------------------------------
  const showToast = useCallback((title: string, detail?: string) => {
    setToast({ id: Date.now(), title, detail });
    toastAnim.setValue(0);
    Animated.sequence([
      Animated.spring(toastAnim, { toValue: 1, useNativeDriver: true, friction: 7 }),
      Animated.delay(2200),
      Animated.timing(toastAnim, { toValue: 0, duration: 250, useNativeDriver: true }),
    ]).start(({ finished }) => { if (finished) setToast(null); });
  }, [toastAnim]);

  // ---------------------------------------------------------------------------
  // Open interstitial: every Nth game opened (admin: game_open_interstitial).
  // Requested as the game starts loading and shown over the loading screen;
  // if it isn't ready within OPEN_AD_MAX_WAIT_MS the chance is skipped.
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (!selectedGame) return;
    gameOpensTotal += 1;
    gameOpensSinceOpenAd += 1;
    // Off unless the server has the placement (never on bundled guesses alone).
    if (!openPlacement?.enabled || !openAdUnitId || isAdPenalized()) return;
    if (useAppStore.getState().isAdPlaying) return;
    if (!canShowOpen(gameOpensSinceOpenAd, gameOpensTotal)) return;

    const session = sessionRef.current;
    const deadline = Date.now() + OPEN_AD_MAX_WAIT_MS;
    const adSessionId = `game-open-${Date.now()}`;
    const ad = InterstitialAd.createForAdRequest(openAdUnitId);
    const unsubs: Array<() => void> = [];
    let showing = false;
    const dispose = () => { unsubs.forEach((u) => u()); unsubs.length = 0; };
    const finish = () => {
      dispose();
      if (!showing) return;
      showing = false;
      setAdPlaying(false);
      if (sessionRef.current === session && !menuOpenRef.current && !continueOfferRef.current) send('resume');
    };
    unsubs.push(ad.addAdEventListener(AdEventType.LOADED, () => {
      const stillStarting = sessionRef.current === session && Date.now() < deadline;
      if (!stillStarting || exitInFlightRef.current || menuOpenRef.current || continueOfferRef.current || useAppStore.getState().isAdPlaying) {
        dispose();
        return;
      }
      showing = true;
      gameOpensSinceOpenAd = 0;
      send('pause');
      setAdPlaying(true);
      reportAdEvent({ placementKey: 'game_open_interstitial', adType: 'INTERSTITIAL', eventType: 'LOADED', screen: 'GAMES', sessionId: adSessionId });
      ad.show().catch(finish);
    }));
    unsubs.push(ad.addAdEventListener(AdEventType.CLOSED, () => {
      reportAdEvent({ placementKey: 'game_open_interstitial', adType: 'INTERSTITIAL', eventType: 'DISMISSED', screen: 'GAMES', sessionId: adSessionId });
      recordOpenShown();
      finish();
    }));
    unsubs.push(ad.addAdEventListener(AdEventType.ERROR, finish));
    reportAdEvent({ placementKey: 'game_open_interstitial', adType: 'INTERSTITIAL', eventType: 'REQUESTED', screen: 'GAMES', sessionId: adSessionId });
    loadAdWhenReady(ad, dispose);
    // Leaving before it showed: drop the listeners (a showing ad cleans up on close).
    return () => { if (!showing) dispose(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGame?.id]);

  // ---------------------------------------------------------------------------
  // Continue offer: when the player dies, games that support it ask (via
  // ReelGames.requestContinue) and we offer "watch an ad to continue". The
  // rewarded ad is preloaded so the offer is only made when one is ready.
  // Coins (REWARDED_GAME_CONTINUE rule) are credited by AdMob SSV.
  // ---------------------------------------------------------------------------
  useEffect(() => { getDeviceId().then(setDeviceId).catch(() => undefined); }, []);

  const continueAllowed = useCallback(() =>
    !!continuePlacement?.enabled &&
    !!continueAdUnitId &&
    gameSettings.continuesPerRun > 0 &&
    continuesThisSessionRef.current < (continuePlacement?.maxPerSession ?? 10) &&
    !isAdPenalized(),
  [continuePlacement, continueAdUnitId, gameSettings.continuesPerRun]);

  /** Tells the game whether an offer can be made right now. */
  const syncContinueAvailable = useCallback(() => {
    send('continue_available', !!continueAdRef.current && continueAllowed());
  }, [send, continueAllowed]);

  const preloadContinueAd = useCallback(() => {
    if (!selectedGame || !deviceId || !continueAdUnitId || continueAdRef.current || !continueAllowed()) return;
    const session = sessionRef.current;
    preloadRewardedAd({
      kind: 'rewarded',
      unitId: continueAdUnitId,
      adType: CONTINUE_AD_TYPE,
      deviceId,
      onReady: (ad) => {
        if (sessionRef.current !== session) return;
        continueAdRef.current = ad;
        syncContinueAvailable();
      },
      onExpire: (ad) => {
        if (continueAdRef.current !== ad) return;
        continueAdRef.current = null;
        syncContinueAvailable();
      },
    });
  }, [selectedGame, deviceId, continueAdUnitId, continueAllowed, syncContinueAvailable]);

  useEffect(() => {
    if (!selectedGame) return;
    preloadContinueAd();
    return () => { continueAdRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGame?.id, deviceId, continueAdUnitId, continuePlacement?.enabled]);

  const declineContinue = useCallback(() => {
    setContinueOffer(null);
    send('continue_decline');
  }, [send]);

  // Countdown: the offer declines itself so a run never hangs on the dialog.
  useEffect(() => {
    if (!continueOffer || continueOffer.watching) return;
    if (continueOffer.secondsLeft <= 0) {
      declineContinue();
      return;
    }
    const t = setTimeout(() => setContinueOffer((o) => (o && !o.watching ? { ...o, secondsLeft: o.secondsLeft - 1 } : o)), 1000);
    return () => clearTimeout(t);
  }, [continueOffer, declineContinue]);

  const watchContinueAd = useCallback(() => {
    const ad = continueAdRef.current;
    continueAdRef.current = null;
    if (!ad || useAppStore.getState().isAdPlaying) {
      declineContinue();
      return;
    }
    const session = sessionRef.current;
    const adSessionId = `game-continue-${Date.now()}`;
    const coins = continueCoinsRule?.enabled ? continueCoinsRule.coinsAwarded : 0;
    const paysCoins = coins > 0 && canWatchAd();
    let earned = false;
    let done = false;
    const unsubs: Array<() => void> = [];
    const report = (eventType: 'LOADED' | 'EARNED_REWARD' | 'FAILED_TO_LOAD') =>
      reportAdEvent({ placementKey: 'game_continue_rewarded', adType: 'REWARDED', eventType, screen: 'GAMES', sessionId: adSessionId });
    const finish = () => {
      if (done) return;
      done = true;
      unsubs.forEach((u) => u());
      setAdPlaying(false);
      useAppStore.setState({ lastAnyAdTimestamp: Date.now() });
      if (sessionRef.current !== session) return;
      setContinueOffer(null);
      if (earned) {
        continuesThisSessionRef.current += 1;
        send('continue');
        triggerHaptic('success', 'haptics_ad_reward');
        if (paysCoins) {
          updateBalance(coins);
          incrementAdCount();
          scheduleBalanceResync(coins);
          showToast(`+${coins} VIB`, 'Run continued');
        }
      } else {
        send('continue_decline');
      }
      syncContinueAvailable();
      preloadContinueAd();
    };
    unsubs.push(ad.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => {
      earned = true;
      report('EARNED_REWARD');
    }));
    unsubs.push(ad.addAdEventListener(AdEventType.CLOSED, () => {
      reportAdEventWithPenaltyCheck({ placementKey: 'game_continue_rewarded', adType: 'REWARDED', eventType: 'DISMISSED', screen: 'GAMES', sessionId: adSessionId });
      finish();
    }));
    unsubs.push(ad.addAdEventListener(AdEventType.ERROR, () => { report('FAILED_TO_LOAD'); finish(); }));
    setContinueOffer((o) => (o ? { ...o, watching: true } : o));
    setAdPlaying(true);
    report('LOADED');
    ad.show().catch(finish);
  }, [continueCoinsRule, canWatchAd, declineContinue, send, setAdPlaying, updateBalance, incrementAdCount, syncContinueAvailable, preloadContinueAd]);

  const onMessage = useCallback((event: WebViewMessageEvent) => {
    if (!selectedGame) return;
    let msg: GameMessage;
    try { msg = JSON.parse(event.nativeEvent.data); } catch { return; }
    if (msg?.source !== 'reelgames') return;

    switch (msg.type) {
      case 'loaded':
        syncContinueAvailable();
        break;
      case 'ready':
        setLoading(false);
        if (muted) send('mute', true);
        // An open ad may be on screen while the game finished booting.
        if (useAppStore.getState().isAdPlaying) send('pause');
        syncContinueAvailable();
        break;
      case 'continue_offer':
        // The game is frozen at the moment of death waiting for an answer.
        if (!continueAdRef.current || !continueAllowed() || exitInFlightRef.current || useAppStore.getState().isAdPlaying) {
          send('continue_decline');
          break;
        }
        setMenuOpen(false);
        triggerHaptic('warning');
        setContinueOffer({
          score: typeof msg.score === 'number' ? msg.score : null,
          secondsLeft: Math.max(3, gameSettings.continueCountdownSeconds || 8),
          watching: false,
        });
        break;
      case 'gameover': {
        const now = Date.now();
        const result = recordGameOver(selectedGame.id, typeof msg.score === 'number' ? msg.score : null, now - runStartRef.current);
        runStartRef.current = now;
        gameOversRef.current += 1;
        gameOversSinceAdRef.current += 1;
        if (result.levelUp) {
          triggerHaptic('success');
          showToast(`Arcade level ${result.level}!`, `+${result.xpGained} XP`);
        } else if (result.newBest) {
          triggerHaptic('success');
          showToast(`New best: ${result.best?.toLocaleString()}`, `+${result.xpGained} XP`);
        } else if (result.xpGained > 0) {
          showToast(`+${result.xpGained} XP`, result.best !== null ? `Best ${result.best.toLocaleString()}` : undefined);
        }
        setTimeout(maybeShowGameOverAd, GAME_OVER_AD_DELAY_MS);
        break;
      }
      case 'level': {
        const gained = recordLevelComplete(selectedGame.id);
        showToast(msg.level != null ? `Level ${msg.level} cleared` : 'Level cleared', `+${gained} XP`);
        break;
      }
      default:
        break;
    }
  }, [selectedGame, muted, send, recordGameOver, recordLevelComplete, showToast, maybeShowGameOverAd, syncContinueAvailable, continueAllowed, gameSettings.continueCountdownSeconds]);

  // ---------------------------------------------------------------------------
  // Pause menu.
  // ---------------------------------------------------------------------------
  const openMenu = useCallback(() => {
    if (menuOpenRef.current) return;
    send('pause');
    setMenuOpen(true);
  }, [send]);

  const resumeGame = useCallback(() => {
    setMenuOpen(false);
    send('resume');
  }, [send]);

  const restartGame = useCallback(() => {
    setMenuOpen(false);
    runStartRef.current = Date.now();
    send('restart');
  }, [send]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    setMuted(next);
    send('mute', next);
  }, [muted, setMuted, send]);

  // Backgrounding pauses the game (and its audio) behind the pause menu, so
  // coming back never drops the player straight into live action.
  useEffect(() => {
    if (!selectedGame) return;
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active' && !useAppStore.getState().isAdPlaying && !continueOfferRef.current) openMenu();
    });
    return () => sub.remove();
  }, [selectedGame, openMenu]);

  const handleGameExit = () => {
    if (exitInFlightRef.current) return;
    setMenuOpen(false);
    send('pause');

    exitCountRef.current += 1;

    if (!gameCompletionAdUnitId || isAdPlaying || isAdPenalized() || !canShow(1, exitCountRef.current)) {
      onExit();
      return;
    }

    exitInFlightRef.current = true;
    setAdPlaying(true);
    const sessionId = `game-completion-${Date.now()}`;

    reportAdEvent({
      placementKey: 'game_completion_interstitial',
      adType: 'INTERSTITIAL',
      eventType: 'REQUESTED',
      screen: 'GAMES',
      sessionId,
    });

    const ad = InterstitialAd.createForAdRequest(gameCompletionAdUnitId);

    // Leaving a game must never be held hostage by an ad: if it hasn't loaded
    // within a few seconds, just exit.
    const loadTimer = setTimeout(() => cleanup(), GAME_EXIT_AD_TIMEOUT_MS);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      clearTimeout(loadTimer);
      exitInFlightRef.current = false;
      setAdPlaying(false);
      onExit();
      unsubscribeLoaded();
      unsubscribeClosed();
      unsubscribeError();
      unsubscribersRef.current = [];
    };

    const unsubscribeLoaded = ad.addAdEventListener(AdEventType.LOADED, () => {
      // Loaded in time — the ad itself now owns the exit (CLOSED/ERROR clean up).
      clearTimeout(loadTimer);
      reportAdEvent({
        placementKey: 'game_completion_interstitial',
        adType: 'INTERSTITIAL',
        eventType: 'LOADED',
        screen: 'GAMES',
        sessionId,
      });
      ad.show();
    });

    const unsubscribeClosed = ad.addAdEventListener(AdEventType.CLOSED, () => {
      reportAdEvent({
        placementKey: 'game_completion_interstitial',
        adType: 'INTERSTITIAL',
        eventType: 'DISMISSED',
        screen: 'GAMES',
        sessionId,
      });
      recordShown();
      cleanup();
    });

    const unsubscribeError = ad.addAdEventListener(AdEventType.ERROR, (error) => {
      reportAdEvent({
        placementKey: 'game_completion_interstitial',
        adType: 'INTERSTITIAL',
        eventType: 'FAILED_TO_LOAD',
        screen: 'GAMES',
        sessionId,
        errorCode: error?.message,
      });
      cleanup();
    });

    unsubscribersRef.current = [unsubscribeLoaded, unsubscribeClosed, unsubscribeError];

    // Guard against ad.load() itself throwing synchronously (unusual, but
    // seen with misconfigured ad units) — without this the exit flow would
    // hang with exitInFlightRef stuck true and the user unable to leave.
    loadAdWhenReady(ad, cleanup);
  };

  // Hardware back behaves like a native game: first press pauses (menu),
  // a second press resumes. Leaving is an explicit "Quit" in the menu.
  useImperativeHandle(ref, () => ({
    handleBack: () => {
      if (!selectedGame) return false;
      if (exitInFlightRef.current) return true;
      if (continueOfferRef.current) {
        if (!useAppStore.getState().isAdPlaying) declineContinue();
        return true;
      }
      // Nothing played yet: leave without the exit ad.
      if (loadError || loading) {
        onExit();
        return true;
      }
      if (menuOpenRef.current) resumeGame();
      else openMenu();
      return true;
    },
  }));

  if (!selectedGame) return null;

  const progress = levelFromXp(xp);
  // Sound setting, game id and the admin-managed audio for this game, read by
  // the games runtime (games/sdk/reelgames.js) before any game script runs.
  // `<` is escaped so a URL can't close the script context.
  const injectedBefore = `window.__REEL_APP__ = ${JSON.stringify({
    muted,
    gameId: selectedGame.id,
    audio: selectedGame.audio ?? null,
    continueOffer: { available: false, perRun: gameSettings.continuesPerRun },
  }).replace(/</g, '\\u003c')}; true;`;
  const origin = gameOrigin(selectedGame);

  return (
    <View style={styles.playerRoot}>
      <SystemBars hidden style="light" />
      <View style={styles.webViewWrap}>
        {!loadError && (
          <WebView
            ref={webRef}
            key={reloadKey}
            source={{ uri: gameUrl(selectedGame) }}
            style={styles.webView}
            injectedJavaScriptBeforeContentLoaded={injectedBefore}
            onMessage={onMessage}
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            androidLayerType="hardware"
            overScrollMode="never"
            setBuiltInZoomControls={false}
            setDisplayZoomControls={false}
            textZoom={100}
            bounces={false}
            scrollEnabled={false}
            showsHorizontalScrollIndicator={false}
            showsVerticalScrollIndicator={false}
            javaScriptEnabled
            domStorageEnabled
            webviewDebuggingEnabled={__DEV__}
            // These are third-party HTML5 games. Keep navigation on the games
            // origin: a game (or an ad script inside one) could otherwise
            // redirect this in-app WebView to any site. Other links open in
            // the system browser instead.
            originWhitelist={[origin]}
            setSupportMultipleWindows={false}
            onShouldStartLoadWithRequest={(request) => {
              if (request.url.startsWith(origin) || request.url === 'about:blank') return true;
              if (/^https?:\/\//.test(request.url) && request.isTopFrame !== false) {
                Linking.openURL(request.url).catch(() => undefined);
              }
              return false;
            }}
            onLoadStart={() => { setLoading(true); setLoadError(false); }}
            // Phaser games post 'ready' once booted; anything else is shown
            // as soon as the page has loaded.
            onLoadEnd={() => setTimeout(() => setLoading(false), 400)}
            onError={() => { setLoading(false); setLoadError(true); }}
            onHttpError={(e) => {
              // Only the page itself failing is fatal; a missing sprite isn't.
              if (e.nativeEvent.url?.replace(/\/$/, '') === gameUrl(selectedGame).replace(/\/$/, '')) {
                setLoading(false);
                setLoadError(true);
              }
            }}
            // Android kills a WebView's renderer under memory pressure. Without
            // this the game area just goes blank; reload it instead.
            onRenderProcessGone={() => setReloadKey((k) => k + 1)}
            onContentProcessDidTerminate={() => setReloadKey((k) => k + 1)}
          />
        )}

        {!loading && !loadError && !menuOpen && !continueOffer && (
          <TouchableOpacity
            style={[styles.pauseButton, { top: Math.max(insets.top, 10) + 6, left: Math.max(insets.left, 10) + 6 }]}
            onPress={openMenu}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Pause game"
          >
            <Pause color="#FFF" size={18} fill="#FFF" />
          </TouchableOpacity>
        )}

        {toast && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.toast,
              { top: Math.max(insets.top, 10) + 8 },
              { opacity: toastAnim, transform: [{ translateY: toastAnim.interpolate({ inputRange: [0, 1], outputRange: [-30, 0] }) }] },
            ]}
          >
            <Trophy color="#FFC93C" size={18} />
            <View style={styles.toastCopy}>
              <Text style={styles.toastTitle}>{toast.title}</Text>
              {!!toast.detail && <Text style={styles.toastDetail}>{toast.detail}</Text>}
            </View>
          </Animated.View>
        )}

        {continueOffer && !continueOffer.watching && (
          <View style={styles.menuScrim}>
            <View style={styles.menuCard}>
              <View style={styles.countdownRing}>
                <Text style={styles.countdownText}>{continueOffer.secondsLeft}</Text>
              </View>
              <Text style={styles.menuKicker}>SECOND CHANCE</Text>
              <Text style={styles.menuTitle}>Continue?</Text>
              {continueOffer.score != null && (
                <Text style={styles.continueScore}>Score {continueOffer.score.toLocaleString()}</Text>
              )}
              <Text style={styles.continueCopy}>Watch a short ad and keep this run going.</Text>
              {!!continueCoinsRule?.enabled && continueCoinsRule.coinsAwarded > 0 && canWatchAd() && (
                <View style={styles.continueCoins}>
                  <Coins color="#FFC93C" size={15} />
                  <Text style={styles.continueCoinsText}>+{continueCoinsRule.coinsAwarded} VIB for watching</Text>
                </View>
              )}
              <TouchableOpacity style={[styles.menuButton, styles.menuPrimary]} onPress={watchContinueAd} accessibilityRole="button">
                <Clapperboard color="#1d1d24" size={18} />
                <Text style={[styles.menuButtonText, styles.menuPrimaryText]}>Watch ad & continue</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.menuButton} onPress={declineContinue} accessibilityRole="button">
                <Text style={[styles.menuButtonText, { color: 'rgba(255,255,255,0.7)' }]}>No thanks</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {menuOpen && (
          <View style={styles.menuScrim}>
            <View style={styles.menuCard}>
              <Text style={styles.menuKicker}>PAUSED</Text>
              <Text style={styles.menuTitle} numberOfLines={1}>{selectedGame.title}</Text>
              <View style={styles.statsRow}>
                <View style={styles.statBox}>
                  <Text style={styles.statValue}>{stats?.best != null ? stats.best.toLocaleString() : '—'}</Text>
                  <Text style={styles.statLabel}>Best</Text>
                </View>
                <View style={styles.statBox}>
                  <Text style={styles.statValue}>{stats?.plays ?? 0}</Text>
                  <Text style={styles.statLabel}>Runs</Text>
                </View>
                <View style={styles.statBox}>
                  <Text style={styles.statValue}>Lv {progress.level}</Text>
                  <Text style={styles.statLabel}>Arcade</Text>
                </View>
              </View>
              <View style={styles.xpTrack}>
                <View style={[styles.xpFill, { width: `${Math.round((progress.into / progress.needed) * 100)}%` }]} />
              </View>
              <Text style={styles.xpText}>{progress.into} / {progress.needed} XP to level {progress.level + 1}</Text>

              <TouchableOpacity style={[styles.menuButton, styles.menuPrimary]} onPress={resumeGame} accessibilityRole="button">
                <Play color="#1d1d24" size={18} fill="#1d1d24" />
                <Text style={[styles.menuButtonText, styles.menuPrimaryText]}>Resume</Text>
              </TouchableOpacity>
              <View style={styles.menuRow}>
                <TouchableOpacity style={[styles.menuButton, styles.menuHalf]} onPress={restartGame} accessibilityRole="button">
                  <RotateCcw color="#FFF" size={17} />
                  <Text style={styles.menuButtonText}>Restart</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.menuButton, styles.menuHalf]} onPress={toggleMute} accessibilityRole="button">
                  {muted ? <VolumeX color="#FFF" size={17} /> : <Volume2 color="#FFF" size={17} />}
                  <Text style={styles.menuButtonText}>{muted ? 'Sound off' : 'Sound on'}</Text>
                </TouchableOpacity>
              </View>
              <TouchableOpacity style={[styles.menuButton, styles.menuQuit]} onPress={handleGameExit} accessibilityRole="button">
                <LogOut color="#FF8A8A" size={17} />
                <Text style={[styles.menuButtonText, { color: '#FF8A8A' }]}>Quit game</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {loading && !loadError ? (
          <View style={styles.loader}>
            {/* Carries the card's already-loaded thumbnail into the loading
                state instead of cutting to a flat background. */}
            {!!thumbnailUrl(selectedGame) && (
              <Image
                source={{ uri: thumbnailUrl(selectedGame) }}
                style={StyleSheet.absoluteFillObject}
                contentFit="cover"
                cachePolicy="memory-disk"
                blurRadius={12}
              />
            )}
            <View style={styles.loaderScrim} />
            <Text style={styles.loaderTitle}>{selectedGame.title}</Text>
            <ActivityIndicator color={selectedGame.accent} style={{ marginTop: 16 }} />
            <Text style={styles.loaderText}>Loading game</Text>
            <TouchableOpacity style={[styles.loaderBack, { top: Math.max(insets.top, 10) + 6 }]} onPress={onExit} hitSlop={12}>
              <Text style={styles.retryButtonText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        {loadError ? (
          <View style={styles.loader}>
            <Text style={styles.loaderText}>Couldn't load this game.</Text>
            <View style={styles.menuRow}>
              <TouchableOpacity style={styles.retryButton} onPress={onExit}>
                <Text style={styles.retryButtonText}>Back</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.retryButton, { backgroundColor: '#FFC93C' }]}
                onPress={() => { setLoadError(false); setReloadKey((k) => k + 1); }}
              >
                <Text style={[styles.retryButtonText, { color: '#1d1d24' }]}>Retry</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}
      </View>
    </View>
  );
});

GamePlayerOverlay.displayName = 'GamePlayerOverlay';

const styles = StyleSheet.create({
  playerRoot: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#000',
    zIndex: 9999,
    elevation: 9999,
  },
  webViewWrap: {
    flex: 1,
    backgroundColor: '#000',
  },
  webView: {
    flex: 1,
    backgroundColor: '#000',
  },
  pauseButton: {
    position: 'absolute',
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  toast: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(20,20,28,0.92)',
    borderRadius: 999,
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,201,60,0.5)',
  },
  toastCopy: {
    marginLeft: 10,
  },
  toastTitle: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '800',
  },
  toastDetail: {
    color: '#FFC93C',
    fontSize: 12,
    fontWeight: '700',
  },
  menuScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  menuCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#1d1d24',
    borderRadius: 24,
    padding: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  menuKicker: {
    color: '#FFC93C',
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 2,
    textAlign: 'center',
  },
  menuTitle: {
    color: '#FFF',
    fontSize: 22,
    fontWeight: '900',
    textAlign: 'center',
    marginTop: 4,
  },
  statsRow: {
    flexDirection: 'row',
    marginTop: 18,
    gap: 8,
  },
  statBox: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 14,
    paddingVertical: 10,
    alignItems: 'center',
  },
  statValue: {
    color: '#FFF',
    fontSize: 17,
    fontWeight: '900',
  },
  statLabel: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 11,
    fontWeight: '700',
    marginTop: 2,
    textTransform: 'uppercase',
  },
  xpTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.1)',
    marginTop: 14,
    overflow: 'hidden',
  },
  xpFill: {
    height: '100%',
    backgroundColor: '#FFC93C',
    borderRadius: 3,
  },
  xpText: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 6,
    textAlign: 'center',
  },
  menuRow: {
    flexDirection: 'row',
    gap: 10,
  },
  menuButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderRadius: 999,
    paddingVertical: 13,
    marginTop: 10,
  },
  menuHalf: {
    flex: 1,
  },
  menuPrimary: {
    backgroundColor: '#FFC93C',
    marginTop: 20,
  },
  menuPrimaryText: {
    color: '#1d1d24',
  },
  countdownRing: {
    alignSelf: 'center',
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 3,
    borderColor: '#FFC93C',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  countdownText: {
    color: '#FFF',
    fontSize: 22,
    fontWeight: '900',
  },
  continueScore: {
    color: 'rgba(255,255,255,0.65)',
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 4,
  },
  continueCopy: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
    marginTop: 12,
  },
  continueCoins: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 10,
  },
  continueCoinsText: {
    color: '#FFC93C',
    fontSize: 13,
    fontWeight: '800',
  },
  menuQuit: {
    backgroundColor: 'rgba(255,90,90,0.10)',
  },
  menuButtonText: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '800',
  },
  loader: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: '#111',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  loaderScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(17,17,17,0.55)',
  },
  loaderTitle: {
    color: '#FFF',
    fontSize: 22,
    fontWeight: '900',
    textAlign: 'center',
    paddingHorizontal: 24,
  },
  loaderText: {
    color: 'rgba(255,255,255,0.6)',
    marginTop: 12,
    fontSize: 14,
    fontWeight: '600',
  },
  loaderBack: {
    position: 'absolute',
    left: 16,
    backgroundColor: 'rgba(0,0,0,0.4)',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 16,
  },
  retryButton: {
    marginTop: 16,
    backgroundColor: '#2A2A2A',
    paddingVertical: 10,
    paddingHorizontal: 24,
    borderRadius: 20,
  },
  retryButtonText: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
