import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Local arcade progression: per-game best score / plays / levels cleared and
 * an overall "Arcade level" from XP earned by finishing runs.
 *
 * Deliberately local and coin-free: game scores come from third-party HTML5
 * code running in a WebView, so they're trivially forgeable and must never
 * feed the coin economy. Coins for playing still come only from the
 * server-validated GAMES_PLAYED mission metric.
 */

export type GameStats = {
  plays: number;
  best: number | null;
  levelsCleared: number;
  lastPlayedAt: number;
};

export type RunResult = {
  xpGained: number;
  newBest: boolean;
  best: number | null;
  levelUp: boolean;
  level: number;
};

const XP_PER_RUN = 10;
const XP_PER_LEVEL_CLEARED = 15;
const XP_NEW_BEST_BONUS = 20;
// Opening a game and quitting straight away earns nothing.
const MIN_RUN_MS = 15_000;

/** XP needed to go from `level` to `level + 1`. Gentle curve: 100, 150, 200, ... */
export const xpForLevel = (level: number) => 50 + level * 50;

export const levelFromXp = (xp: number) => {
  let level = 1;
  let remaining = xp;
  while (remaining >= xpForLevel(level)) {
    remaining -= xpForLevel(level);
    level += 1;
  }
  return { level, into: remaining, needed: xpForLevel(level) };
};

type GameStatsState = {
  games: Record<string, GameStats>;
  xp: number;
  muted: boolean;
  setMuted: (muted: boolean) => void;
  recordGameOver: (gameId: string, score: number | null, runMs: number) => RunResult;
  recordLevelComplete: (gameId: string) => number;
  recordOpen: (gameId: string) => void;
};

const empty = (): GameStats => ({ plays: 0, best: null, levelsCleared: 0, lastPlayedAt: 0 });

const sanitizeScore = (score: number | null) =>
  typeof score === 'number' && Number.isFinite(score) && score >= 0 && score < 1e9 ? Math.floor(score) : null;

export const useGameStatsStore = create<GameStatsState>()(
  persist(
    (set, get) => ({
      games: {},
      xp: 0,
      muted: false,
      setMuted: (muted) => set({ muted }),
      recordOpen: (gameId) => {
        const prev = get().games[gameId] ?? empty();
        set({ games: { ...get().games, [gameId]: { ...prev, lastPlayedAt: Date.now() } } });
      },
      recordGameOver: (gameId, rawScore, runMs) => {
        const state = get();
        const prev = state.games[gameId] ?? empty();
        const score = sanitizeScore(rawScore);
        const newBest = score !== null && score > 0 && (prev.best === null || score > prev.best);
        const xpGained = runMs >= MIN_RUN_MS ? XP_PER_RUN + (newBest ? XP_NEW_BEST_BONUS : 0) : 0;
        const before = levelFromXp(state.xp).level;
        const xp = state.xp + xpGained;
        const after = levelFromXp(xp).level;
        const best = newBest ? score : prev.best;
        set({
          xp,
          games: { ...state.games, [gameId]: { ...prev, plays: prev.plays + 1, best, lastPlayedAt: Date.now() } },
        });
        return { xpGained, newBest, best, levelUp: after > before, level: after };
      },
      recordLevelComplete: (gameId) => {
        const state = get();
        const prev = state.games[gameId] ?? empty();
        set({
          xp: state.xp + XP_PER_LEVEL_CLEARED,
          games: { ...state.games, [gameId]: { ...prev, levelsCleared: prev.levelsCleared + 1, lastPlayedAt: Date.now() } },
        });
        return XP_PER_LEVEL_CLEARED;
      },
    }),
    {
      name: 'game-stats',
      storage: createJSONStorage(() => AsyncStorage),
      version: 1,
    },
  ),
);
