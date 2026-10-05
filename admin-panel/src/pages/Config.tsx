import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Edit3, Plus, Radio, Save, Settings, Sparkles, X } from 'lucide-react';
import { getConfig, updateConfig, getContentStrings, updateContentString } from '../services/api';

type ConfigEntry = {
  key: string;
  value: string;
};

type ConfigCategory = {
  title: string;
  subtitle: string;
  tone: 'economy' | 'limits' | 'streaks' | 'behavior' | 'ads';
  keys: string[];
};

// Superseded keys. They are still in the AppConfig table from older seeds but
// nothing reads them any more — the real values live on dedicated pages.
// Shown in their own clearly-labelled group so nobody edits them expecting an
// effect.
const LEGACY_KEYS: Record<string, string> = {
  ad_rewarded_coins: 'No effect — set coins per ad in Ad Reward Rules (REWARDED).',
  ad_rewarded_interstitial_coins: 'No effect — set in Ad Reward Rules (REWARDED_INTERSTITIAL).',
  ad_rewarded_discover_coins: 'No effect — set in Ad Reward Rules (REWARDED_DISCOVER).',
  daily_ad_cap: 'No effect — set "max ads per day" in Daily Cap Policies (DEFAULT tier).',
  ad_cooldown_seconds: 'No effect — set cooldowns in Ad Reward Rules and Daily Cap Policies.',
  referral_percent: 'Fallback only — used for tier 1 when referral_percent_tier_1 is not set.',
  max_level: 'No effect — levels come from the fixed XP table on the backend.',
  xp_per_level: 'No effect — levels come from the fixed XP table on the backend.',
  streak_bonus_multiplier: 'No effect — only the 7-day and 30-day milestone bonuses exist.',
  post_ad_lockout_ms: 'No effect — the app uses a fixed post-ad lockout.',
  session_grace_period_seconds: 'No effect — not read anywhere.',
};

const descriptions: Record<string, string> = {
  ...LEGACY_KEYS,
  min_withdrawal_coins: 'Minimum coin cost of a catalog item that can be redeemed.',
  daily_bonus_coins: 'Coins for the daily check-in (Home streak card / Rewards daily bonus). Once per UTC day.',
  daily_mission_bonus_coins: 'Extra coins for completing ALL daily missions (on top of each mission\'s own reward). Once per UTC day.',
  coin_to_inr_rate: 'Exchange rate: coins to INR (e.g. 0.10 = 10 coins per ₹1).',
  referral_percent_tier_1: 'Percent of a referred friend\'s redeemed coin cost paid to the referrer (tier 1).',
  referral_percent_tier_2: 'Referral commission percent for tier 2 referrals.',
  referral_percent_tier_3: 'Referral commission percent for tier 3 referrals.',
  admob_android_app_id: 'Android AdMob app ID used in the native manifest at build time.',
  admob_android_app_open_ad_unit_id: 'App open ad unit (shown on return to the app after 30s+ away).',
  admob_android_rewarded_card_ad_unit_id: 'Rewarded unit for REWARDED (Home, Wallet, Shorts reward cards).',
  admob_android_rewarded_discover_ad_unit_id: 'Rewarded unit for REWARDED_DISCOVER. Must differ from the card unit, or SSV pays the lower of the two rules.',
  admob_android_rewarded_interstitial_card_ad_unit_id: 'Rewarded interstitial unit (Shorts break card).',
  admob_android_game_completion_ad_unit_id: 'Interstitial unit shown when leaving a game.',
  admob_android_game_continue_ad_unit_id: 'Rewarded unit for "watch an ad to continue" in games. Use a dedicated unit.',
  admob_android_interstitial_nav_ad_unit_id: 'Interstitial unit for tab-switch ads (only if nav_ads_enabled flag is on).',
  admob_android_wallet_interstitial_ad_unit_id: 'Interstitial unit shown when entering the Wallet tab.',
  admob_android_native_ad_unit_id: 'Native advanced unit (article detail).',
  admob_android_news_banner_ad_unit_id: 'Banner unit (article detail).',
  xp_per_coin_ratio: 'XP granted per rewarded-ad coin (e.g. 2 = 1 XP per 2 coins).',
  streak_bonus_7: 'Bonus coins for reaching a 7-day streak.',
  streak_bonus_30: 'Bonus coins for reaching a 30-day streak.',
  ad_farming_window_minutes: 'Window for detecting rewarded ads closed before the reward.',
  ad_farming_min_sample: 'Minimum rewarded sessions in the window before a penalty can apply.',
  ad_farming_abandon_threshold: 'Fraction (0-1) of sessions closed early that triggers a cooldown penalty.',
  ad_farming_penalty_base_seconds: 'Base penalty (seconds) during which rewarded ads are not offered.',
  ad_farming_penalty_max_seconds: 'Maximum penalty length (seconds).',
  ad_farming_fraud_sample: 'Sessions needed before a fraud incident is filed.',
  ad_farming_fraud_threshold: 'Abandon fraction (0-1) that files a fraud incident.',
  amazon_associate_tag: "Amazon Associates store/tracking ID. Auto-appended as ?tag=... to any Amazon affiliate product link that doesn't already specify one — products in Affiliate Products never need it typed in manually.",
  offerwall_provider_enabled: 'Set to "true" to show the real third-party offerwall (More Offers) in the app once a wall URL is configured below. "false" hides it — admin-curated Offerwall Tasks keep working either way.',
  offerwall_wall_url: 'Wall URL from your offerwall network (AdGate Media, OfferToro, CPX Research, Torox, etc). Use the literal placeholders {{USER_ID}} and {{DEVICE_ID}} wherever the network wants your user/subid — they are substituted per-request. The network\'s S2S reward postback is separately authenticated by OFFERWALL_POSTBACK_SECRET on the backend.',
};

const categories: ConfigCategory[] = [
  {
    title: '💰 Economy',
    subtitle: 'Daily bonuses, exchange value and redemption minimum. Coins per ad are set in Ad Reward Rules; daily ad caps in Daily Cap Policies.',
    tone: 'economy',
    keys: ['daily_bonus_coins', 'daily_mission_bonus_coins', 'coin_to_inr_rate', 'min_withdrawal_coins'],
  },
  {
    title: '🤝 Referrals',
    subtitle: 'Commission paid to the referrer when a referred friend redeems a reward.',
    tone: 'economy',
    keys: ['referral_percent_tier_1', 'referral_percent_tier_2', 'referral_percent_tier_3'],
  },
  {
    title: '📡 AdMob',
    subtitle: 'Ad unit IDs consumed by the mobile app. Give each reward type its own unit.',
    tone: 'ads',
    keys: [
      'admob_android_app_id',
      'admob_android_app_open_ad_unit_id',
      'admob_android_rewarded_card_ad_unit_id',
      'admob_android_rewarded_discover_ad_unit_id',
      'admob_android_rewarded_interstitial_card_ad_unit_id',
      'admob_android_game_completion_ad_unit_id',
      'admob_android_game_continue_ad_unit_id',
      'admob_android_interstitial_nav_ad_unit_id',
      'admob_android_wallet_interstitial_ad_unit_id',
      'admob_android_native_ad_unit_id',
      'admob_android_news_banner_ad_unit_id',
    ],
  },
  {
    title: '🛡️ Ad Farming Guard',
    subtitle: 'Cooldown when a user repeatedly closes rewarded ads before the reward.',
    tone: 'limits',
    keys: [
      'ad_farming_window_minutes', 'ad_farming_min_sample', 'ad_farming_abandon_threshold',
      'ad_farming_penalty_base_seconds', 'ad_farming_penalty_max_seconds',
      'ad_farming_fraud_sample', 'ad_farming_fraud_threshold',
    ],
  },
  {
    title: '🔥 Streaks & XP',
    subtitle: 'Milestone bonuses and XP conversion.',
    tone: 'streaks',
    keys: ['streak_bonus_7', 'streak_bonus_30', 'xp_per_coin_ratio'],
  },
  {
    title: '🛒 Affiliate Store',
    subtitle: 'Amazon/Flipkart affiliate marketplace tracking.',
    tone: 'economy',
    keys: ['amazon_associate_tag'],
  },
  {
    title: '🎯 Offerwall Provider',
    subtitle: 'Real third-party offerwall network wired alongside the admin-curated Offerwall Tasks.',
    tone: 'ads',
    keys: ['offerwall_provider_enabled', 'offerwall_wall_url'],
  },
  {
    title: '🗄️ Legacy (no effect)',
    subtitle: 'Old keys kept for reference. Editing these changes nothing — see each description for where the real setting lives.',
    tone: 'behavior',
    keys: Object.keys(LEGACY_KEYS),
  },
];

const toneClasses = {
  economy: {
    border: 'border-emerald-400/30',
    glow: 'shadow-[0_0_40px_rgba(16,185,129,0.10)]',
    pill: 'bg-emerald-400/10 text-emerald-300 border-emerald-400/25',
    dot: 'bg-emerald-400',
  },
  limits: {
    border: 'border-blue-400/30',
    glow: 'shadow-[0_0_40px_rgba(74,158,255,0.10)]',
    pill: 'bg-blue-400/10 text-blue-300 border-blue-400/25',
    dot: 'bg-blue-400',
  },
  streaks: {
    border: 'border-orange-400/30',
    glow: 'shadow-[0_0_40px_rgba(255,122,26,0.12)]',
    pill: 'bg-orange-400/10 text-orange-300 border-orange-400/25',
    dot: 'bg-orange-400',
  },
  behavior: {
    border: 'border-purple-400/30',
    glow: 'shadow-[0_0_40px_rgba(168,85,247,0.10)]',
    pill: 'bg-purple-400/10 text-purple-300 border-purple-400/25',
    dot: 'bg-purple-400',
  },
  ads: {
    border: 'border-cyan-400/30',
    glow: 'shadow-[0_0_40px_rgba(34,211,238,0.10)]',
    pill: 'bg-cyan-400/10 text-cyan-200 border-cyan-400/25',
    dot: 'bg-cyan-400',
  },
};

const criticalKeys = new Set([
  'coin_to_inr_rate',
  'min_withdrawal_coins',
  'admob_android_app_id',
  'admob_android_app_open_ad_unit_id',
  'admob_android_rewarded_card_ad_unit_id',
  'admob_android_rewarded_discover_ad_unit_id',
  'admob_android_rewarded_interstitial_card_ad_unit_id',
  'admob_android_game_completion_ad_unit_id',
  'admob_android_game_continue_ad_unit_id',
  'admob_android_interstitial_nav_ad_unit_id',
  'admob_android_wallet_interstitial_ad_unit_id',
  'admob_android_native_ad_unit_id',
  'admob_android_news_banner_ad_unit_id',
]);

const ConfigPage = () => {
  const [configs, setConfigs] = useState<ConfigEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [adding, setAdding] = useState(false);
  const [newConfig, setNewConfig] = useState({ key: '', value: '' });
  const [error, setError] = useState('');
  const [savingKey, setSavingKey] = useState<string | null>(null);

  // Auth screen social-proof line ("Join 200,000+ earners", "4.6★ on Play
  // Store", etc.) — a Content String, not an AppConfig key, so it's edited
  // separately from the k/v grid below. Empty by default: the app hides this
  // line entirely until a real value is set here.
  const [socialProof, setSocialProof] = useState('');
  const [socialProofSaving, setSocialProofSaving] = useState(false);
  const [socialProofSaved, setSocialProofSaved] = useState(false);

  useEffect(() => {
    getConfig()
      .then(res => setConfigs(res.data.data || []))
      .catch(err => {
        console.error(err);
        setError('Failed to load configuration.');
      })
      .finally(() => setLoading(false));

    getContentStrings('AUTH')
      .then(res => {
        const entry = (res.data.data || []).find((s: any) => s.key === 'auth.social_proof');
        if (entry) setSocialProof(entry.value || '');
      })
      .catch(() => undefined);
  }, []);

  const handleSaveSocialProof = async () => {
    try {
      setSocialProofSaving(true);
      await updateContentString('auth.social_proof', {
        screen: 'AUTH',
        value: socialProof.trim(),
        description: 'Social-proof line shown under the trust badges on the sign-in screen.',
      });
      setSocialProofSaved(true);
      setTimeout(() => setSocialProofSaved(false), 2000);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Failed to save social proof text.');
    } finally {
      setSocialProofSaving(false);
    }
  };

  const configMap = useMemo(() => new Map(configs.map(config => [config.key, config])), [configs]);
  const configuredKeys = new Set(configs.map(config => config.key));
  const groupedKeys = new Set(categories.flatMap(category => category.keys));
  const customConfigs = configs.filter(config => !groupedKeys.has(config.key));

  const validateConfig = (key: string, value: string, existingValue?: string) => {
    if (!/^[a-z0-9_]{2,80}$/.test(key)) return 'Keys must use lowercase letters, numbers, and underscores.';
    if (value.trim().length === 0) return 'Value cannot be empty.';
    // Config is a plain string k/v store with no per-key type — many keys (coin
    // amounts, exchange rates, ms durations) are consumed as numbers downstream.
    // If this key already holds a number, don't let it silently become non-numeric.
    if (existingValue !== undefined && existingValue.trim().length > 0 && Number.isFinite(Number(existingValue)) && !Number.isFinite(Number(value))) {
      return `"${key}" currently holds a numeric value — the new value must also be numeric.`;
    }
    return '';
  };

  const handleSave = async (key: string) => {
    const validationError = validateConfig(key, editValue, configMap.get(key)?.value);
    if (validationError) {
      setError(validationError);
      return;
    }

    try {
      setError('');
      setSavingKey(key);
      await updateConfig(key, editValue);
      setConfigs(current => {
        const exists = current.some(config => config.key === key);
        return exists
          ? current.map(config => (config.key === key ? { ...config, value: editValue } : config))
          : [{ key, value: editValue }, ...current];
      });
      setEditingKey(null);
    } catch (err: any) {
      console.error(err);
      setError(err.response?.data?.error || 'Failed to update configuration. Check the value and try again.');
    } finally {
      setSavingKey(null);
    }
  };

  const handleAddConfig = async (event: React.FormEvent) => {
    event.preventDefault();
    const key = newConfig.key.trim().toLowerCase();
    const value = newConfig.value.trim();
    const validationError = validateConfig(key, value);
    if (validationError) {
      setError(validationError);
      return;
    }

    try {
      setError('');
      setSavingKey(key);
      await updateConfig(key, value);
      setConfigs(current => [{ key, value }, ...current.filter(config => config.key !== key)]);
      setNewConfig({ key: '', value: '' });
      setAdding(false);
    } catch (err: any) {
      setError(err.response?.data?.error || 'Could not add this configuration key.');
    } finally {
      setSavingKey(null);
    }
  };

  const renderConfigRow = (config: ConfigEntry, tone: ConfigCategory['tone']) => {
    const classes = toneClasses[tone];
    const isEditing = editingKey === config.key;
    const ratePreview = config.key === 'coin_to_inr_rate' && isEditing && Number.isFinite(Number(editValue))
      ? `1,000 coins ≈ ₹${(1000 * Number(editValue)).toFixed(2)}`
      : null;

    return (
      <div
        key={config.key}
        className="group rounded-2xl border border-white/10 bg-[#1E1E1E]/80 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#FFD700]/30 hover:bg-[#252525]"
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <span className={`h-2.5 w-2.5 rounded-full ${classes.dot}`} />
              <h3 className="font-mono text-sm font-semibold text-white">{config.key}</h3>
              <span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${classes.pill}`}>
                {tone}
              </span>
              {criticalKeys.has(config.key) && (
                <span className="inline-flex items-center rounded-full border border-yellow-400/30 bg-yellow-400/10 px-2 py-0.5 text-[11px] font-bold text-yellow-200">
                  <AlertTriangle size={12} className="mr-1" /> Critical
                </span>
              )}
            </div>
            <p className="max-w-3xl text-sm leading-6 text-white/55">{descriptions[config.key] || 'Custom runtime configuration.'}</p>
          </div>

          <div className="flex w-full flex-col gap-3 lg:w-[360px]">
            {isEditing ? (
              <div className="rounded-xl border border-[#FFD700]/30 bg-black/30 p-2">
                <input
                  autoFocus
                  value={editValue}
                  onChange={event => setEditValue(event.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-[#0A0A0A] px-3 py-2 font-mono text-sm text-white outline-none transition focus:border-[#FFD700]/60 focus:ring-2 focus:ring-[#FFD700]/15"
                />
                {ratePreview && <p className="mt-2 text-xs font-medium text-[#FFD700]">{ratePreview}</p>}
              </div>
            ) : (
              <div className="rounded-xl border border-white/10 bg-black/30 px-3 py-2 font-mono text-sm text-white">
                {config.value}
              </div>
            )}

            <div className="flex justify-end gap-2">
              {isEditing ? (
                <>
                  <button
                    onClick={() => setEditingKey(null)}
                    className="inline-flex items-center rounded-lg border border-white/10 px-3 py-2 text-sm font-semibold text-white/60 transition hover:bg-white/5 hover:text-white"
                  >
                    <X size={15} className="mr-1.5" /> Cancel
                  </button>
                  <button
                    onClick={() => handleSave(config.key)}
                    disabled={savingKey === config.key}
                    className="inline-flex items-center rounded-lg bg-[#FFD700] px-3 py-2 text-sm font-bold text-black transition hover:bg-yellow-300 disabled:opacity-60"
                  >
                    <Save size={15} className="mr-1.5" /> {savingKey === config.key ? 'Saving' : 'Save'}
                  </button>
                </>
              ) : (
                <button
                  onClick={() => {
                    setEditingKey(config.key);
                    setEditValue(config.value);
                  }}
                  className="inline-flex items-center rounded-lg border border-white/10 px-3 py-2 text-sm font-semibold text-white/70 transition hover:border-[#FFD700]/35 hover:bg-[#FFD700]/10 hover:text-[#FFD700]"
                >
                  <Edit3 size={15} className="mr-1.5" /> Edit
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  if (loading) {
    return <div className="min-h-screen bg-[#0A0A0A] p-6 text-white">Loading config...</div>;
  }

  return (
    <div className="min-h-screen bg-[#0A0A0A] p-6 text-white">
      <div className="mb-8 overflow-hidden rounded-[28px] border border-white/10 bg-[radial-gradient(circle_at_top_left,rgba(255,215,0,0.18),transparent_34%),linear-gradient(135deg,#161616,#0A0A0A)] p-6 shadow-2xl">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="mb-3 inline-flex items-center rounded-full border border-[#FFD700]/25 bg-[#FFD700]/10 px-3 py-1 text-xs font-bold text-[#FFD700]">
              <Radio size={14} className="mr-2" /> Monetization Control
            </div>
            <h1 className="flex items-center text-3xl font-black tracking-tight text-white">
              <Settings className="mr-3 text-[#FFD700]" /> System Configuration
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-white/60">
              Admin-controlled runtime values for rewards, caps, streaks, XP, and app behavior. Revenue-critical settings are flagged before edits.
            </p>
          </div>
          <button
            onClick={() => setAdding(true)}
            className="inline-flex items-center justify-center rounded-2xl bg-[#FFD700] px-5 py-3 text-sm font-black text-black shadow-[0_0_28px_rgba(255,215,0,0.22)] transition hover:-translate-y-0.5 hover:bg-yellow-300"
          >
            <Plus size={17} className="mr-2" /> Add Config
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="mb-5 rounded-2xl border border-red-500/30 bg-red-500/10 p-4 text-sm font-semibold text-red-200">
          {error}
        </div>
      )}

      <section className="mb-6 rounded-[24px] border border-yellow-400/25 bg-[#161616] p-5 shadow-[0_0_40px_rgba(255,215,0,0.08)]">
        <div className="mb-4 flex items-center gap-2">
          <Sparkles size={20} className="text-yellow-300" />
          <div>
            <h2 className="text-xl font-black text-white">Sign-in Trust Copy</h2>
            <p className="mt-1 text-sm text-white/50">
              A social-proof line shown under the trust badges on the sign-in screen. Leave blank to hide it — never put a number here you can't back up.
            </p>
          </div>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            value={socialProof}
            onChange={e => setSocialProof(e.target.value)}
            placeholder='e.g. "Join 200,000+ earners" or "4.6★ on Play Store"'
            className="w-full flex-1 rounded-xl border border-white/10 bg-[#0A0A0A] px-3 py-3 text-sm text-white outline-none transition focus:border-[#FFD700]/60 focus:ring-2 focus:ring-[#FFD700]/15"
          />
          <button
            onClick={handleSaveSocialProof}
            disabled={socialProofSaving}
            className="inline-flex items-center justify-center rounded-xl bg-[#FFD700] px-5 py-3 text-sm font-black text-black transition hover:bg-yellow-300 disabled:opacity-60"
          >
            <Save size={15} className="mr-1.5" /> {socialProofSaving ? 'Saving' : socialProofSaved ? 'Saved ✓' : 'Save'}
          </button>
        </div>
      </section>

      <div className="space-y-6">
        {categories.map(category => {
          const classes = toneClasses[category.tone];
          const entries = category.keys.map(key => configMap.get(key) || { key, value: configuredKeys.has(key) ? configMap.get(key)!.value : 'Not set' });

          return (
            <section key={category.title} className={`rounded-[24px] border bg-[#161616] p-5 ${classes.border} ${classes.glow}`}>
              <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-xl font-black text-white">{category.title}</h2>
                  <p className="mt-1 text-sm text-white/50">{category.subtitle}</p>
                </div>
                <span className={`self-start rounded-full border px-3 py-1 text-xs font-bold sm:self-auto ${classes.pill}`}>
                  {entries.length} settings
                </span>
              </div>
              <div className="space-y-3">
                {entries.map(entry => renderConfigRow(entry, category.tone))}
              </div>
            </section>
          );
        })}

        {customConfigs.length > 0 && (
          <section className="rounded-[24px] border border-white/10 bg-[#161616] p-5">
            <div className="mb-5">
              <h2 className="text-xl font-black text-white">Custom Configs</h2>
              <p className="mt-1 text-sm text-white/50">Additional runtime values not assigned to a default category.</p>
            </div>
            <div className="space-y-3">{customConfigs.map(entry => renderConfigRow(entry, 'behavior'))}</div>
          </section>
        )}
      </div>

      {adding && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md overflow-hidden rounded-[24px] border border-white/10 bg-[#161616] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 p-5">
              <div>
                <h2 className="text-lg font-black text-white">Add Configuration</h2>
                <p className="mt-1 text-xs text-white/45">Use snake_case keys and string values.</p>
              </div>
              <button onClick={() => setAdding(false)} className="rounded-full p-2 text-white/45 transition hover:bg-white/10 hover:text-white">
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleAddConfig} className="space-y-4 p-5">
              <div>
                <label htmlFor="config-key" className="mb-2 block text-xs font-bold uppercase tracking-wide text-white/45">Key</label>
                <input
                  id="config-key"
                  required
                  value={newConfig.key}
                  onChange={event => setNewConfig({ ...newConfig, key: event.target.value.toLowerCase() })}
                  placeholder="example_config_key"
                  className="w-full rounded-xl border border-white/10 bg-[#0A0A0A] px-3 py-3 font-mono text-sm text-white outline-none transition focus:border-[#FFD700]/60 focus:ring-2 focus:ring-[#FFD700]/15"
                />
              </div>
              <div>
                <label htmlFor="config-value" className="mb-2 block text-xs font-bold uppercase tracking-wide text-white/45">Value</label>
                <input
                  id="config-value"
                  required
                  value={newConfig.value}
                  onChange={event => setNewConfig({ ...newConfig, value: event.target.value })}
                  className="w-full rounded-xl border border-white/10 bg-[#0A0A0A] px-3 py-3 font-mono text-sm text-white outline-none transition focus:border-[#FFD700]/60 focus:ring-2 focus:ring-[#FFD700]/15"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAdding(false)} className="rounded-xl px-4 py-2 text-sm font-semibold text-white/55 transition hover:bg-white/5 hover:text-white">
                  Cancel
                </button>
                <button className="inline-flex items-center rounded-xl bg-[#FFD700] px-4 py-2 text-sm font-black text-black transition hover:bg-yellow-300">
                  <Check size={16} className="mr-1.5" /> Save Config
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default ConfigPage;
