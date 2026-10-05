import { useEffect, useMemo, useState } from 'react';
import { Edit2, ExternalLink, Megaphone, Music, Package, Plus, ToggleLeft, ToggleRight, Trash2, Upload, X } from 'lucide-react';
import {
  createGame, deleteGame, deleteGameAudio, getGameAdSettings, getGames, replaceGamePackage, updateGame,
  updateGameAdSettings, updateGameAudio, uploadGameAudio, uploadGameThumbnail,
} from '../services/api';

type AudioRow = { id: number; slot: string; url: string; volume: number; loop: boolean; originalName?: string | null; sizeBytes: number };
type Game = {
  id: number;
  slug: string;
  title: string;
  subtitle: string;
  accent: string;
  iconName: string;
  orientation: 'portrait' | 'landscape';
  source: 'STATIC' | 'UPLOADED';
  entryUrl: string;
  thumbnailUrl: string | null;
  enabled: boolean;
  sortOrder: number;
  version: number;
  audioSlots: string[];
  builtinAudioKeys: string[];
  audio: AudioRow[];
};

const ICONS = ['Gamepad2', 'Brain', 'RotateCcw', 'Plane', 'Crosshair', 'Shield', 'Zap'];
// Played by the games runtime without any game code.
const AUTO_SLOTS: { slot: string; label: string }[] = [
  { slot: 'music', label: 'Background music (loops)' },
  { slot: 'start', label: 'Start (first tap)' },
  { slot: 'tap', label: 'Every tap' },
  { slot: 'levelup', label: 'Level / stage cleared' },
  { slot: 'gameover', label: 'Game over' },
  { slot: 'continue', label: 'Continue (after the ad)' },
];

const errorText = (e: unknown): string => {
  const err = e as { response?: { data?: { error?: string } }; message?: string };
  return err?.response?.data?.error || err?.message || 'Request failed';
};
const fmtBytes = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

const input = 'w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none focus:border-yellow-400/60';
const label = 'mb-1 block text-xs font-bold uppercase tracking-wide text-white/50';
const btn = 'inline-flex items-center rounded-xl px-3 py-2 text-sm font-semibold transition disabled:opacity-40';

const Modal = ({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
    <div className={`max-h-[90vh] w-full ${wide ? 'max-w-3xl' : 'max-w-lg'} overflow-y-auto rounded-3xl border border-white/10 bg-[#161616] p-6`} onClick={(e) => e.stopPropagation()}>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-xl font-black">{title}</h2>
        <button onClick={onClose} className="rounded-full p-1 text-white/60 hover:bg-white/10"><X size={20} /></button>
      </div>
      {children}
    </div>
  </div>
);

type Meta = { title: string; subtitle: string; orientation: string; accent: string; iconName: string; sortOrder: number; enabled: boolean };

const MetaFields = <T extends Meta>({ form, setForm }: { form: T; setForm: (f: T) => void }) => (
  <div className="grid grid-cols-2 gap-3">
    <div className="col-span-2"><span className={label}>Title</span><input className={input} value={form.title} maxLength={60} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
    <div><span className={label}>Subtitle / genre</span><input className={input} value={form.subtitle} maxLength={40} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} /></div>
    <div><span className={label}>Orientation</span>
      <select className={input} value={form.orientation} onChange={(e) => setForm({ ...form, orientation: e.target.value })}>
        <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
      </select>
    </div>
    <div><span className={label}>Accent colour</span>
      <div className="flex gap-2"><input type="color" className="h-9 w-12 rounded-lg bg-transparent" value={form.accent} onChange={(e) => setForm({ ...form, accent: e.target.value })} /><input className={input} value={form.accent} onChange={(e) => setForm({ ...form, accent: e.target.value })} /></div>
    </div>
    <div><span className={label}>Icon</span>
      <select className={input} value={form.iconName} onChange={(e) => setForm({ ...form, iconName: e.target.value })}>{ICONS.map((i) => <option key={i}>{i}</option>)}</select>
    </div>
    <div><span className={label}>Sort order</span><input type="number" className={input} value={form.sortOrder} onChange={(e) => setForm({ ...form, sortOrder: Number(e.target.value) })} /></div>
    <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Visible in the app</label>
  </div>
);

const Games = () => {
  const [games, setGames] = useState<Game[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [editing, setEditing] = useState<Game | null>(null);
  const [audioFor, setAudioFor] = useState<Game | null>(null);
  const [packageFor, setPackageFor] = useState<Game | null>(null);
  const [adsOpen, setAdsOpen] = useState(false);

  const load = () => {
    setLoading(true);
    getGames()
      .then((res) => {
        const list: Game[] = res.data.data || [];
        setGames(list);
        // keep open dialogs in sync with fresh data
        setAudioFor((cur) => (cur ? list.find((g) => g.id === cur.id) ?? null : null));
      })
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? games.filter((g) => g.title.toLowerCase().includes(q) || g.slug.includes(q)) : games;
  }, [games, filter]);

  const flash = (msg: string) => { setNotice(msg); setTimeout(() => setNotice(''), 4000); };

  const toggle = async (g: Game) => {
    try { await updateGame(g.id, { enabled: !g.enabled }); load(); } catch (e) { setError(errorText(e)); }
  };
  const remove = async (g: Game) => {
    const what = g.source === 'UPLOADED' ? 'its uploaded files and audio' : 'its admin audio (the static-site files stay)';
    if (!window.confirm(`Delete "${g.title}"? This removes the game from the app and deletes ${what}.`)) return;
    try { await deleteGame(g.id); flash('Game deleted'); load(); } catch (e) { setError(errorText(e)); }
  };

  return (
    <div className="min-h-screen bg-[#0A0A0A] p-6 text-white">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="mb-2 inline-flex items-center rounded-full border border-yellow-400/20 bg-yellow-400/10 px-3 py-1 text-xs font-bold text-yellow-300">Games</div>
          <h1 className="text-3xl font-black tracking-tight">Games catalog & audio</h1>
          <p className="mt-2 text-sm text-white/55">Upload new games as a .zip, edit how they appear in the app, and give every game its own sounds. Changes go live within a minute; no redeploy needed.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setAdsOpen(true)} className="inline-flex items-center rounded-2xl border border-white/15 bg-white/5 px-4 py-3 text-sm font-black text-white hover:bg-white/10">
            <Megaphone size={18} className="mr-2" /> Ads & rewards
          </button>
          <button onClick={() => setUploadOpen(true)} className="inline-flex items-center rounded-2xl bg-[#FFD700] px-4 py-3 text-sm font-black text-black hover:bg-yellow-300">
            <Plus size={18} className="mr-2" /> Upload new game
          </button>
        </div>
      </div>

      {error && <div className="mb-4 flex items-center justify-between rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200">{error}<button onClick={() => setError('')}><X size={16} /></button></div>}
      {notice && <div className="mb-4 rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200">{notice}</div>}

      <input className={`${input} mb-4 max-w-sm`} placeholder="Search games…" value={filter} onChange={(e) => setFilter(e.target.value)} />

      <div className="overflow-hidden rounded-[24px] border border-white/10 bg-[#161616]">
        <div className="grid grid-cols-[64px_1.4fr_0.7fr_0.6fr_0.6fr_0.7fr_260px] border-b border-white/10 px-4 py-3 text-xs font-bold uppercase tracking-wide text-white/45">
          <div /> <div>Game</div> <div>Source</div> <div>Screen</div> <div>Audio</div> <div>Status</div> <div className="text-right">Actions</div>
        </div>
        {loading && <div className="p-6 text-sm text-white/50">Loading…</div>}
        {!loading && shown.length === 0 && <div className="p-6 text-sm text-white/50">No games yet. Upload one, or run <code>npm run seed:games</code> on the backend to import the bundled games.</div>}
        {shown.map((g) => (
          <div key={g.id} className="grid grid-cols-[64px_1.4fr_0.7fr_0.6fr_0.6fr_0.7fr_260px] items-center border-b border-white/5 px-4 py-3 text-sm">
            <div className="h-12 w-12 overflow-hidden rounded-xl" style={{ background: g.accent }}>
              {g.thumbnailUrl && <img src={g.thumbnailUrl} alt="" className="h-full w-full object-cover" />}
            </div>
            <div>
              <div className="font-bold">{g.title}</div>
              <div className="text-xs text-white/45">{g.slug} · {g.subtitle}</div>
            </div>
            <div><span className={`rounded-full px-2 py-1 text-xs font-bold ${g.source === 'UPLOADED' ? 'bg-blue-400/15 text-blue-200' : 'bg-white/10 text-white/60'}`}>{g.source === 'UPLOADED' ? `Uploaded v${g.version}` : 'Static site'}</span></div>
            <div className="capitalize text-white/70">{g.orientation}</div>
            <div className="text-white/70">{g.audio.length} file{g.audio.length === 1 ? '' : 's'}</div>
            <div>
              <button onClick={() => toggle(g)} className={`${btn} ${g.enabled ? 'text-emerald-300' : 'text-white/40'}`}>
                {g.enabled ? <ToggleRight size={20} className="mr-1" /> : <ToggleLeft size={20} className="mr-1" />}{g.enabled ? 'Live' : 'Hidden'}
              </button>
            </div>
            <div className="flex justify-end gap-1">
              <a href={g.entryUrl} target="_blank" rel="noreferrer" title="Open game" className={`${btn} text-white/60 hover:bg-white/10`}><ExternalLink size={16} /></a>
              <button title="Audio" onClick={() => setAudioFor(g)} className={`${btn} text-yellow-200 hover:bg-white/10`}><Music size={16} className="mr-1" />Audio</button>
              <button title="Edit" onClick={() => setEditing(g)} className={`${btn} text-white/70 hover:bg-white/10`}><Edit2 size={16} /></button>
              <button title="Upload a new version" onClick={() => setPackageFor(g)} className={`${btn} text-blue-200 hover:bg-white/10`}><Package size={16} /></button>
              <button title="Delete" onClick={() => remove(g)} className={`${btn} text-red-300 hover:bg-white/10`}><Trash2 size={16} /></button>
            </div>
          </div>
        ))}
      </div>

      {uploadOpen && <UploadDialog onClose={() => setUploadOpen(false)} onDone={(msg) => { setUploadOpen(false); flash(msg); load(); }} />}
      {packageFor && <PackageDialog game={packageFor} onClose={() => setPackageFor(null)} onDone={(msg) => { setPackageFor(null); flash(msg); load(); }} />}
      {editing && <EditDialog game={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); flash('Saved'); load(); }} />}
      {adsOpen && <AdsDialog onClose={() => setAdsOpen(false)} onSaved={() => { setAdsOpen(false); flash('Ad settings saved; the app picks them up on its next config refresh.'); }} />}
      {audioFor && <AudioDialog game={audioFor} onClose={() => setAudioFor(null)} onChanged={load} />}
    </div>
  );
};

const PackageHelp = () => (
  <div className="rounded-2xl border border-white/10 bg-black/30 p-4 text-xs leading-relaxed text-white/60">
    <div className="mb-1 font-bold text-white/80">Package format</div>
    A <b>.zip</b> with <code>index.html</code> at the top (or inside one folder) and every asset referenced with relative paths
    (<code>js/</code>, <code>assets/</code>…). Optional <code>thumbnail.png</code> at the root becomes the card image.
    The mobile runtime is added automatically: phone screen fit, pause/mute, admin audio. To trigger sounds from your code call
    <code> ReelGames.sfx('jump')</code>; report results with <code>ReelGames.gameOver(score)</code> and <code>ReelGames.levelComplete(level)</code>.
    Max 80 MB, no server-side code.
  </div>
);

const UploadDialog = ({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) => {
  const [form, setForm] = useState({ slug: '', title: '', subtitle: 'Arcade', orientation: 'portrait', accent: '#FFD700', iconName: 'Gamepad2', sortOrder: 0, enabled: false });
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async () => {
    if (!file) return setErr('Choose a .zip file');
    setBusy(true); setErr('');
    const fd = new FormData();
    Object.entries(form).forEach(([k, v]) => fd.append(k, String(v)));
    fd.append('package', file);
    try {
      const res = await createGame(fd, setProgress);
      const skipped: string[] = res.data.package?.skipped || [];
      onDone(`Uploaded "${form.title}" (${res.data.package?.files} files)${skipped.length ? `; skipped ${skipped.length} unsupported file(s)` : ''}.${form.enabled ? '' : ' It is hidden until you switch it Live.'}`);
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <Modal title="Upload new game" onClose={onClose}>
      <div className="space-y-4">
        <PackageHelp />
        <div><span className={label}>Game .zip</span><input type="file" accept=".zip,application/zip" className="text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
        <div><span className={label}>Slug (permanent id, e.g. space-runner)</span>
          <input className={input} value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} />
        </div>
        <MetaFields form={form} setForm={setForm} />
        {busy && <div className="h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full bg-yellow-400" style={{ width: `${progress}%` }} /></div>}
        {err && <div className="text-sm text-red-300">{err}</div>}
        <button disabled={busy || !form.slug || !form.title} onClick={submit} className={`${btn} w-full justify-center bg-[#FFD700] py-3 font-black text-black`}>
          <Upload size={16} className="mr-2" />{busy ? `Uploading ${progress}%…` : 'Upload game'}
        </button>
      </div>
    </Modal>
  );
};

const PackageDialog = ({ game, onClose, onDone }: { game: Game; onClose: () => void; onDone: (msg: string) => void }) => {
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async () => {
    if (!file) return setErr('Choose a .zip file');
    setBusy(true); setErr('');
    const fd = new FormData();
    fd.append('package', file);
    try {
      const res = await replaceGamePackage(game.id, fd, setProgress);
      onDone(`"${game.title}" updated to version ${res.data.data.version}.`);
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={`New version of ${game.title}`} onClose={onClose}>
      <div className="space-y-4">
        {game.source === 'STATIC' && <div className="rounded-xl border border-blue-400/30 bg-blue-400/10 p-3 text-xs text-blue-100">This game is served from the static games site. Uploading a package switches it to an uploaded copy that you can update from here from now on.</div>}
        <PackageHelp />
        <input type="file" accept=".zip,application/zip" className="text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        {busy && <div className="h-2 overflow-hidden rounded-full bg-white/10"><div className="h-full bg-yellow-400" style={{ width: `${progress}%` }} /></div>}
        {err && <div className="text-sm text-red-300">{err}</div>}
        <button disabled={busy || !file} onClick={submit} className={`${btn} w-full justify-center bg-[#FFD700] py-3 font-black text-black`}>{busy ? `Uploading ${progress}%…` : 'Upload new version'}</button>
      </div>
    </Modal>
  );
};

const EditDialog = ({ game, onClose, onDone }: { game: Game; onClose: () => void; onDone: () => void }) => {
  const [form, setForm] = useState({ title: game.title, subtitle: game.subtitle, orientation: game.orientation, accent: game.accent, iconName: game.iconName, sortOrder: game.sortOrder, enabled: game.enabled });
  const [slots, setSlots] = useState(game.audioSlots.join(', '));
  const [thumb, setThumb] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const audioSlots = slots.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      await updateGame(game.id, { ...form, audioSlots });
      if (thumb) {
        const fd = new FormData();
        fd.append('file', thumb);
        await uploadGameThumbnail(game.id, fd);
      }
      onDone();
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Edit ${game.title}`} onClose={onClose}>
      <div className="space-y-4">
        <MetaFields form={form} setForm={setForm} />
        <div><span className={label}>Thumbnail (PNG/JPG/WebP, max 2 MB)</span><input type="file" accept="image/png,image/jpeg,image/webp" className="text-sm" onChange={(e) => setThumb(e.target.files?.[0] ?? null)} /></div>
        <div><span className={label}>Sound slots this game triggers (comma separated)</span>
          <input className={input} value={slots} onChange={(e) => setSlots(e.target.value)} placeholder="jump, score, hit" />
          <div className="mt-1 text-xs text-white/40">Only add slots the game's code calls with ReelGames.sfx('…').</div>
        </div>
        {err && <div className="text-sm text-red-300">{err}</div>}
        <button disabled={busy} onClick={save} className={`${btn} w-full justify-center bg-[#FFD700] py-3 font-black text-black`}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </Modal>
  );
};

const AudioDialog = ({ game, onClose, onChanged }: { game: Game; onClose: () => void; onChanged: () => void }) => {
  const [busySlot, setBusySlot] = useState('');
  const [err, setErr] = useState('');
  const [custom, setCustom] = useState('');
  const bySlot = useMemo(() => Object.fromEntries(game.audio.map((a) => [a.slot, a])), [game.audio]);

  const sections: { title: string; hint: string; rows: { slot: string; label: string }[] }[] = [
    { title: 'Automatic', hint: 'Played by the runtime for every game.', rows: AUTO_SLOTS },
    {
      title: 'Game events',
      hint: 'Triggered by this game\'s code.',
      rows: [...new Set([...game.audioSlots, ...game.audio.map((a) => a.slot).filter((s) => s !== 'music' && !s.startsWith('builtin:') && !AUTO_SLOTS.some((x) => x.slot === s))])]
        .map((s) => ({ slot: s, label: s })),
    },
    {
      title: 'Replace the game\'s own sounds',
      hint: 'Sounds the game ships with; upload to override.',
      rows: game.builtinAudioKeys.map((k) => ({ slot: `builtin:${k}`, label: k })),
    },
  ];

  const upload = async (slot: string, file: File) => {
    setBusySlot(slot); setErr('');
    const fd = new FormData();
    fd.append('file', file);
    fd.append('volume', String(bySlot[slot]?.volume ?? (slot === 'music' ? 0.6 : 1)));
    try { await uploadGameAudio(game.id, slot, fd); onChanged(); } catch (e) { setErr(errorText(e)); } finally { setBusySlot(''); }
  };
  const setVolume = async (slot: string, volume: number) => {
    try { await updateGameAudio(game.id, slot, { volume }); onChanged(); } catch (e) { setErr(errorText(e)); }
  };
  const remove = async (slot: string) => {
    if (!window.confirm(`Remove the "${slot}" sound?`)) return;
    try { await deleteGameAudio(game.id, slot); onChanged(); } catch (e) { setErr(errorText(e)); }
  };

  const Row = ({ slot, text }: { slot: string; text: string }) => {
    const a = bySlot[slot];
    return (
      <div className="flex flex-wrap items-center gap-3 border-b border-white/5 py-3">
        <div className="w-44 shrink-0">
          <div className="text-sm font-bold">{text}</div>
          <div className="text-xs text-white/40">{a ? `${a.originalName || 'audio'} · ${fmtBytes(a.sizeBytes)}` : 'No sound'}</div>
        </div>
        {a ? <audio controls src={a.url} className="h-8 w-56" preload="none" /> : <div className="w-56" />}
        {a && (
          <label className="flex items-center gap-2 text-xs text-white/60">Vol
            <input type="range" min={0} max={1} step={0.05} defaultValue={a.volume} onMouseUp={(e) => setVolume(slot, Number((e.target as HTMLInputElement).value))} onTouchEnd={(e) => setVolume(slot, Number((e.target as HTMLInputElement).value))} />
          </label>
        )}
        <label className={`${btn} cursor-pointer bg-white/10 hover:bg-white/15`}>
          <Upload size={14} className="mr-1" />{busySlot === slot ? 'Uploading…' : a ? 'Replace' : 'Upload'}
          <input type="file" accept="audio/*" className="hidden" disabled={!!busySlot} onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(slot, f); e.target.value = ''; }} />
        </label>
        {a && <button onClick={() => remove(slot)} className={`${btn} text-red-300 hover:bg-white/10`}><Trash2 size={14} /></button>}
      </div>
    );
  };

  return (
    <Modal title={`Audio · ${game.title}`} onClose={onClose} wide>
      <p className="mb-4 text-sm text-white/55">MP3, OGG, WAV, M4A or WebM, max 15 MB each. Keep effects short (under 2 s) and music loops under ~2 MB so games start fast. Players hear changes the next time they open the game.</p>
      {err && <div className="mb-3 text-sm text-red-300">{err}</div>}
      {sections.map((sec) => sec.rows.length > 0 && (
        <div key={sec.title} className="mb-5">
          <div className="text-xs font-bold uppercase tracking-wide text-yellow-300">{sec.title}</div>
          <div className="mb-1 text-xs text-white/40">{sec.hint}</div>
          {sec.rows.map((r) => <Row key={r.slot} slot={r.slot} text={r.label} />)}
        </div>
      ))}
      <div className="flex gap-2">
        <input className={input} placeholder="Add a custom slot (e.g. bonus)" value={custom} onChange={(e) => setCustom(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))} />
        <button disabled={!custom} onClick={async () => {
          try { await updateGame(game.id, { audioSlots: [...new Set([...game.audioSlots, custom])] }); setCustom(''); onChanged(); } catch (e) { setErr(errorText(e)); }
        }} className={`${btn} bg-white/10`}>Add</button>
      </div>
    </Modal>
  );
};

type Placement = { key: string; enabled: boolean; intervalMin: number; intervalMax: number; cooldownSeconds: number; maxPerSession: number; skipFirstNActions: number };
type AdSettings = {
  placements: Placement[];
  rewardRule: { enabled: boolean; coinsAwarded: number; dailyCapForType: number } | null;
  settings: { continuesPerRun: number; continueCountdownSeconds: number };
  continueAdUnitId: string;
};

const INTERSTITIALS: { key: string; title: string; hint: string; unit: string }[] = [
  { key: 'game_open_interstitial', title: 'When a game opens', hint: 'Shown over the loading screen, only if ready within a few seconds.', unit: 'opens' },
  { key: 'game_over_interstitial', title: 'After a game over', hint: 'Shown after the result screen, never mid-play.', unit: 'game overs' },
  { key: 'game_completion_interstitial', title: 'When leaving a game', hint: 'Shown on "Quit game"; skipped if it does not load quickly.', unit: 'exits' },
];

const NumField = ({ label: text, value, onChange, min = 0, suffix }: { label: string; value: number; onChange: (n: number) => void; min?: number; suffix?: string }) => (
  <label className="block">
    <span className={label}>{text}</span>
    <div className="flex items-center gap-2">
      <input type="number" min={min} className={input} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {suffix && <span className="shrink-0 text-xs text-white/40">{suffix}</span>}
    </div>
  </label>
);

const AdsDialog = ({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) => {
  const [data, setData] = useState<AdSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    getGameAdSettings().then((res) => setData(res.data.data)).catch((e) => setErr(errorText(e)));
  }, []);

  if (!data) {
    return <Modal title="Game ads & rewards" onClose={onClose} wide>{err ? <div className="text-sm text-red-300">{err}</div> : <div className="text-sm text-white/50">Loading…</div>}</Modal>;
  }

  const placement = (key: string) => data.placements.find((p) => p.key === key);
  const setPlacement = (key: string, patch: Partial<Placement>) =>
    setData({ ...data, placements: data.placements.map((p) => (p.key === key ? { ...p, ...patch } : p)) });
  const cont = placement('game_continue_rewarded');
  const rule = data.rewardRule ?? { enabled: true, coinsAwarded: 0, dailyCapForType: 20 };
  const continueOn = !!cont?.enabled && rule.enabled;

  const save = async () => {
    setBusy(true); setErr('');
    try {
      const placements: Record<string, Partial<Placement>> = {};
      data.placements.forEach(({ key, enabled, intervalMin, intervalMax, cooldownSeconds, maxPerSession, skipFirstNActions }) => {
        placements[key] = { enabled, intervalMin, intervalMax, cooldownSeconds, maxPerSession, skipFirstNActions };
      });
      await updateGameAdSettings({
        placements,
        rewardRule: { enabled: rule.enabled, coinsAwarded: rule.coinsAwarded, dailyCapForType: rule.dailyCapForType },
        settings: data.settings,
        continueAdUnitId: data.continueAdUnitId,
      });
      onSaved();
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <Modal title="Game ads & rewards" onClose={onClose} wide>
      <div className="space-y-6">
        <section className="rounded-2xl border border-white/10 bg-black/30 p-4">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <div className="font-black">Continue after dying (rewarded)</div>
              <div className="text-xs text-white/50">The player is offered "Watch an ad to continue" when they die, in games that support it.</div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={continueOn} onChange={(e) => {
                const on = e.target.checked;
                setData({ ...data, rewardRule: { ...rule, enabled: on }, placements: data.placements.map((p) => (p.key === 'game_continue_rewarded' ? { ...p, enabled: on } : p)) });
              }} /> Enabled
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <NumField label="Coins (VIB) per continue ad" value={rule.coinsAwarded} onChange={(n) => setData({ ...data, rewardRule: { ...rule, coinsAwarded: n } })} suffix="0 = none" />
            <NumField label="Continues per run" value={data.settings.continuesPerRun} min={0} onChange={(n) => setData({ ...data, settings: { ...data.settings, continuesPerRun: n } })} suffix="0–5" />
            <NumField label="Offer countdown" value={data.settings.continueCountdownSeconds} min={3} onChange={(n) => setData({ ...data, settings: { ...data.settings, continueCountdownSeconds: n } })} suffix="seconds" />
            {cont && <NumField label="Max continues per game session" value={cont.maxPerSession} onChange={(n) => setPlacement(cont.key, { maxPerSession: n })} />}
            <NumField label="Paid continue ads per user/day" value={rule.dailyCapForType} onChange={(n) => setData({ ...data, rewardRule: { ...rule, dailyCapForType: n } })} suffix="coins stop after" />
          </div>
          <label className="mt-3 block">
            <span className={label}>AdMob rewarded ad unit for continues</span>
            <input className={input} placeholder="ca-app-pub-xxxxxxxxxxxxxxxx/yyyyyyyyyy" value={data.continueAdUnitId} onChange={(e) => setData({ ...data, continueAdUnitId: e.target.value.trim() })} />
            <div className="mt-1 text-xs text-white/40">Use a <b>dedicated</b> rewarded unit. If it is shared with another rewarded placement that pays a different amount, every ad on that unit is paid at the lowest amount. Without a unit the offer is not shown in release builds.</div>
          </label>
        </section>

        <section className="rounded-2xl border border-white/10 bg-black/30 p-4">
          <div className="mb-1 font-black">Interstitials</div>
          <div className="mb-3 text-xs text-white/50">"Every N" counts within one app session. Cooldown also applies across all ads in the app.</div>
          {INTERSTITIALS.map((it) => {
            const p = placement(it.key);
            if (!p) return null;
            return (
              <div key={it.key} className="border-t border-white/5 py-3">
                <div className="mb-2 flex items-center justify-between">
                  <div>
                    <div className="text-sm font-bold">{it.title}</div>
                    <div className="text-xs text-white/40">{it.hint}</div>
                  </div>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={p.enabled} onChange={(e) => setPlacement(p.key, { enabled: e.target.checked })} /> Enabled</label>
                </div>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                  <NumField label="Every N (min)" min={1} value={p.intervalMin} onChange={(n) => setPlacement(p.key, { intervalMin: n })} suffix={it.unit} />
                  <NumField label="Every N (max)" min={1} value={p.intervalMax} onChange={(n) => setPlacement(p.key, { intervalMax: n })} />
                  <NumField label="Skip first" value={p.skipFirstNActions} onChange={(n) => setPlacement(p.key, { skipFirstNActions: n })} />
                  <NumField label="Cooldown" value={p.cooldownSeconds} onChange={(n) => setPlacement(p.key, { cooldownSeconds: n })} suffix="s" />
                  <NumField label="Max / session" value={p.maxPerSession} onChange={(n) => setPlacement(p.key, { maxPerSession: n })} />
                </div>
              </div>
            );
          })}
        </section>

        {err && <div className="text-sm text-red-300">{err}</div>}
        <button disabled={busy} onClick={save} className={`${btn} w-full justify-center bg-[#FFD700] py-3 font-black text-black`}>{busy ? 'Saving…' : 'Save ad settings'}</button>
      </div>
    </Modal>
  );
};

export default Games;
