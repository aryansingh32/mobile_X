import { Gamepad2 } from 'lucide-react-native';
import apiClient from './client';
import { GAMES_METADATA, ICON_MAP } from './games_metadata';

/** Static games site (games shipped with the site deploy). */
export const GAME_ORIGIN = 'https://games-9up.pages.dev';

export type GameAudioItem = { url: string; volume?: number; loop?: boolean };

/** Admin-managed audio for one game (see backend gamesController). */
export type GameAudio = {
  music: GameAudioItem | null;
  sfx: Record<string, GameAudioItem>;
  builtin: Record<string, GameAudioItem>;
};

export type Game = {
  id: string;
  title: string;
  subtitle: string;
  /** Static-site folder (fallback catalog); uploaded games use entryUrl. */
  path: string;
  /** Static-site relative thumbnail path, or an absolute URL. */
  thumbnail: string;
  accent: string;
  orientation: 'portrait' | 'landscape';
  /** Absolute URL of the game's page (admin catalog). */
  entryUrl?: string;
  audio?: GameAudio;
  icon?: any; // lucide icon
};

const isAbsolute = (u: string) => /^https?:\/\//i.test(u);

export const gameUrl = (game: Game) => game.entryUrl || `${GAME_ORIGIN}/${game.path}/`;
export const thumbnailUrl = (game: Game) =>
  !game.thumbnail ? '' : isAbsolute(game.thumbnail) ? game.thumbnail : `${GAME_ORIGIN}/${game.thumbnail}`;

/** Origin the game page is served from (static site, API /play, or a CDN). */
export const gameOrigin = (game: Game): string => {
  const m = gameUrl(game).match(/^(https?:\/\/[^/]+)/i);
  return m ? m[1] : GAME_ORIGIN;
};

/** Bundled catalog — used offline or if the API is unreachable. */
const bundledGames = (): Game[] =>
  Object.keys(GAMES_METADATA).map((id) => {
    const meta = GAMES_METADATA[id];
    return {
      id: meta.id,
      title: meta.title,
      subtitle: meta.subtitle,
      path: meta.path,
      thumbnail: meta.thumbnail,
      accent: meta.accent,
      orientation: meta.orientation ?? 'portrait',
      icon: ICON_MAP[meta.iconName] || Gamepad2,
    };
  });

type ApiGame = {
  id: string;
  title: string;
  subtitle: string;
  accent: string;
  iconName: string;
  orientation: 'portrait' | 'landscape';
  entryUrl: string;
  thumbnailUrl: string | null;
  audio: GameAudio;
};

/**
 * The games catalog, managed from the admin panel (GET /api/games): titles,
 * order, uploaded games and per-game audio change without an app release or
 * a games-site redeploy. Never throws — falls back to the bundled list.
 */
export const fetchGamesFromOrigin = async (): Promise<Game[]> => {
  try {
    const { data } = await apiClient.get('/api/games', { timeout: 10000 });
    const rows: ApiGame[] = Array.isArray(data?.data) ? data.data : [];
    if (rows.length === 0) return bundledGames();
    return rows.map((g) => ({
      id: g.id,
      title: g.title,
      subtitle: g.subtitle,
      path: g.id,
      thumbnail: g.thumbnailUrl || '',
      accent: g.accent || '#FFD700',
      orientation: g.orientation === 'landscape' ? 'landscape' : 'portrait',
      entryUrl: g.entryUrl,
      audio: g.audio,
      icon: ICON_MAP[g.iconName] || Gamepad2,
    }));
  } catch {
    return bundledGames();
  }
};
