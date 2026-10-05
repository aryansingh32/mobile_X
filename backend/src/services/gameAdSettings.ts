import prisma from '../config/db';

/**
 * Game ads and rewards, all editable from the admin panel (Games → Ads &
 * rewards) and delivered to the app in the remote config payload:
 *
 *  - game_open_interstitial    interstitial as a game opens (every Nth open)
 *  - game_over_interstitial    interstitial after a run ends (every Nth game over)
 *  - game_completion_interstitial  interstitial when leaving a game
 *  - game_continue_rewarded    "watch an ad to continue" offer after dying;
 *                              pays the REWARDED_GAME_CONTINUE reward rule
 *
 * Rows are created on first use so the feature works without a seed run.
 */

export const GAME_CONTINUE_AD_TYPE = 'REWARDED_GAME_CONTINUE';
export const GAME_CONTINUE_AD_UNIT_CONFIG_KEY = 'admob_android_game_continue_ad_unit_id';

export const GAME_PLACEMENT_DEFAULTS = [
  {
    key: 'game_open_interstitial', screen: 'GAMES', adFormat: 'INTERSTITIAL', enabled: true,
    intervalMin: 3, intervalMax: 4, cooldownSeconds: 180, maxPerSession: 4, skipFirstNActions: 1,
    adUnitKey: 'GAME_COMPLETION',
  },
  {
    key: 'game_over_interstitial', screen: 'GAMES', adFormat: 'INTERSTITIAL', enabled: true,
    intervalMin: 3, intervalMax: 3, cooldownSeconds: 120, maxPerSession: 8, skipFirstNActions: 1,
    adUnitKey: 'GAME_COMPLETION',
  },
  {
    key: 'game_completion_interstitial', screen: 'GAMES', adFormat: 'INTERSTITIAL', enabled: true,
    intervalMin: 1, intervalMax: 1, cooldownSeconds: 120, maxPerSession: 6, skipFirstNActions: 0,
    adUnitKey: 'GAME_COMPLETION',
  },
  {
    key: 'game_continue_rewarded', screen: 'GAMES', adFormat: 'REWARDED', enabled: true,
    intervalMin: 1, intervalMax: 1, cooldownSeconds: 0, maxPerSession: 10, skipFirstNActions: 0,
    adUnitKey: GAME_CONTINUE_AD_TYPE,
  },
] as const;

export const GAME_PLACEMENT_KEYS = GAME_PLACEMENT_DEFAULTS.map((p) => p.key);

export const GAME_CONTINUE_RULE_DEFAULT = {
  adType: GAME_CONTINUE_AD_TYPE,
  coinsAwarded: 10,
  dailyCapForType: 20,
  cooldownSeconds: 0,
  enabled: true,
  requiresFullWatch: true,
};

/** AppConfig keys → payload field, with defaults and allowed ranges. */
export const GAME_SETTING_FIELDS = {
  continuesPerRun: { key: 'games_continues_per_run', default: 1, min: 0, max: 5 },
  continueCountdownSeconds: { key: 'games_continue_countdown_seconds', default: 8, min: 3, max: 30 },
} as const;

export type GameSettings = { -readonly [K in keyof typeof GAME_SETTING_FIELDS]: number };

export const GAME_SETTING_KEYS = Object.values(GAME_SETTING_FIELDS).map((f) => f.key);

/** Builds the app-facing settings from AppConfig rows (missing → defaults). */
export const gameSettingsFrom = (rows: { key: string; value: string }[]): GameSettings => {
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const out = {} as GameSettings;
  for (const [name, f] of Object.entries(GAME_SETTING_FIELDS) as [keyof GameSettings, (typeof GAME_SETTING_FIELDS)[keyof GameSettings]][]) {
    const n = Number.parseInt(byKey.get(f.key) ?? '', 10);
    out[name] = Number.isFinite(n) ? Math.min(f.max, Math.max(f.min, n)) : f.default;
  }
  return out;
};

/**
 * Flags the app reads that admins must be able to toggle. The admin panel can
 * only edit existing flag rows, so a flag that was never seeded is invisible
 * there (the affiliate store stayed hidden with no way to turn it on).
 */
const REQUIRED_FEATURE_FLAGS = [
  { key: 'affiliate_store_enabled', category: 'KILL_SWITCH', enabled: true, description: 'Affiliate Store: Shop tab in Earn and the Store section on Home' },
];

/** Creates any missing placement / reward-rule / flag rows with the defaults. */
export const ensureGameAdConfig = async (): Promise<boolean> => {
  const [placements, rule, flags] = await prisma.$transaction([
    prisma.adPlacement.createMany({ data: GAME_PLACEMENT_DEFAULTS.map((p) => ({ ...p })), skipDuplicates: true }),
    prisma.adRewardRule.createMany({ data: [GAME_CONTINUE_RULE_DEFAULT], skipDuplicates: true }),
    prisma.featureFlag.createMany({ data: REQUIRED_FEATURE_FLAGS, skipDuplicates: true }),
  ]);
  return placements.count + rule.count + flags.count > 0;
};
