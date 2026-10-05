import { Request, Response } from 'express';
import prisma from '../config/db';
import { sendControllerError } from '../utils/errorResponse';
import { invalidateCache } from '../middlewares/cacheMiddleware';
import { putObject, deleteObject, publicUrl } from '../services/storageService';
import { storeGamePackage, deleteGameVersion, deleteGameFiles, SLUG_RE } from '../services/gamePackageService';
import logger from '../utils/logger';
import { Prisma } from '@prisma/client';
import { bumpConfigVersion } from './configController';
import {
  ensureGameAdConfig, gameSettingsFrom, GAME_CONTINUE_AD_TYPE, GAME_CONTINUE_AD_UNIT_CONFIG_KEY,
  GAME_PLACEMENT_KEYS, GAME_SETTING_FIELDS, GAME_SETTING_KEYS,
} from '../services/gameAdSettings';

/**
 * Admin-managed games catalog + per-game audio.
 *
 * Audio slots:
 *  - "music"           background loop
 *  - sfx slots         played by the game code via ReelGames.sfx('<slot>');
 *                      "tap", "start", "levelup" and "gameover" are also
 *                      triggered automatically by the runtime
 *  - "builtin:<key>"   replaces a sound the game loads itself (Phaser key)
 */

export const STANDARD_SLOTS = ['music', 'tap', 'start', 'jump', 'score', 'coin', 'hit', 'shoot', 'explode', 'powerup', 'win', 'lose', 'levelup', 'gameover', 'continue'];
const SLOT_RE = /^(music|[a-z][a-z0-9_]{1,30}|builtin:[A-Za-z0-9_\-. ]{1,64})$/;
const AUDIO_TYPES: Record<string, string> = {
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
  'audio/wave': 'wav', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/webm': 'webm',
};
const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const ORIENTATIONS = ['portrait', 'landscape'];
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

const badRequest = (message: string) => Object.assign(new Error(message), { statusCode: 400 });
const notFound = (message = 'Game not found') => Object.assign(new Error(message), { statusCode: 404 });

const refreshCaches = () => invalidateCache('/api/games');

const parseId = (raw: unknown): number => {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw badRequest('Invalid id');
  return id;
};

const shapeAudio = (rows: { slot: string; url: string; volume: number; loop: boolean }[]) => {
  const out: { music: any; sfx: Record<string, any>; builtin: Record<string, any> } = { music: null, sfx: {}, builtin: {} };
  for (const r of rows) {
    const item = { url: r.url, volume: r.volume, loop: r.loop };
    if (r.slot === 'music') out.music = { ...item, loop: true };
    else if (r.slot.startsWith('builtin:')) out.builtin[r.slot.slice(8)] = item;
    else out.sfx[r.slot] = item;
  }
  return out;
};

/** Validates and normalises editable metadata (create + update). */
const readMeta = (body: any, partial: boolean) => {
  const data: Record<string, unknown> = {};
  const str = (k: string, max: number) => {
    if (body[k] === undefined) return;
    const v = String(body[k]).trim();
    if (!v || v.length > max) throw badRequest(`${k} must be 1-${max} characters`);
    data[k] = v;
  };
  str('title', 60);
  str('subtitle', 40);
  str('iconName', 30);
  if (body.accent !== undefined) {
    if (!HEX_RE.test(String(body.accent))) throw badRequest('accent must be a #RRGGBB colour');
    data.accent = String(body.accent);
  }
  if (body.orientation !== undefined) {
    if (!ORIENTATIONS.includes(String(body.orientation))) throw badRequest('orientation must be portrait or landscape');
    data.orientation = String(body.orientation);
  }
  if (body.enabled !== undefined) data.enabled = body.enabled === true || body.enabled === 'true';
  if (body.sortOrder !== undefined) {
    const n = Number(body.sortOrder);
    if (!Number.isInteger(n) || n < -10000 || n > 10000) throw badRequest('sortOrder must be an integer');
    data.sortOrder = n;
  }
  if (body.audioSlots !== undefined) {
    const raw = typeof body.audioSlots === 'string' ? JSON.parse(body.audioSlots || '[]') : body.audioSlots;
    if (!Array.isArray(raw) || raw.length > 40 || raw.some((s: unknown) => typeof s !== 'string' || !SLOT_RE.test(s))) {
      throw badRequest('audioSlots must be a list of slot names');
    }
    data.audioSlots = [...new Set(raw)];
  }
  if (!partial && !data.title) throw badRequest('title is required');
  return data;
};

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

/** GET /api/games — enabled games with their audio manifest. */
export const listGames = async (_req: Request, res: Response): Promise<void> => {
  try {
    const games = await prisma.game.findMany({
      where: { enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      include: { audio: true },
    });
    res.json({
      data: games.map((g) => ({
        id: g.slug,
        title: g.title,
        subtitle: g.subtitle,
        accent: g.accent,
        iconName: g.iconName,
        orientation: g.orientation,
        entryUrl: g.entryUrl,
        thumbnailUrl: g.thumbnailUrl,
        version: g.version,
        audio: shapeAudio(g.audio),
      })),
    });
  } catch (error) {
    sendControllerError(res, error);
  }
};

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export const adminListGames = async (_req: Request, res: Response): Promise<void> => {
  try {
    const games = await prisma.game.findMany({
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      include: { audio: { orderBy: { slot: 'asc' } } },
    });
    res.json({ data: games, standardSlots: STANDARD_SLOTS });
  } catch (error) {
    sendControllerError(res, error);
  }
};

/** POST /api/admin/games (multipart: package=<zip>, slug, title, ...) */
export const adminCreateGame = async (req: Request, res: Response): Promise<void> => {
  try {
    const file = (req as any).file as Express.Multer.File | undefined;
    const slug = String(req.body.slug || '').trim().toLowerCase();
    if (!SLUG_RE.test(slug)) throw badRequest('slug must be 2-41 chars: lowercase letters, digits and dashes');
    if (!file) throw badRequest('Upload the game as a .zip (field "package")');
    const meta = readMeta(req.body, false);
    if (await prisma.game.findUnique({ where: { slug } })) throw Object.assign(new Error('A game with this slug already exists'), { statusCode: 409 });

    const pkg = await storeGamePackage(slug, 1, file.buffer);
    const game = await prisma.game.create({
      data: {
        ...(meta as any),
        slug,
        source: 'UPLOADED',
        entryUrl: pkg.entryUrl,
        thumbnailUrl: pkg.thumbnailUrl,
        version: 1,
        builtinAudioKeys: pkg.builtinAudioKeys,
        // New uploads start disabled so they can be checked before going live.
        enabled: (meta as any).enabled ?? false,
      },
    });
    await refreshCaches();
    logger.info('Game uploaded', { slug, files: pkg.fileCount, bytes: pkg.totalBytes, admin: (req as any).user?.id });
    res.status(201).json({ data: game, package: { files: pkg.fileCount, bytes: pkg.totalBytes, skipped: pkg.skipped } });
  } catch (error) {
    sendControllerError(res, error);
  }
};

/** POST /api/admin/games/:id/package — replace the game's files (new version). */
export const adminReplacePackage = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseId(req.params.id);
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) throw badRequest('Upload the game as a .zip (field "package")');
    const game = await prisma.game.findUnique({ where: { id } });
    if (!game) throw notFound();

    const next = game.version + 1;
    const pkg = await storeGamePackage(game.slug, next, file.buffer);
    const updated = await prisma.game.update({
      where: { id },
      data: {
        source: 'UPLOADED',
        entryUrl: pkg.entryUrl,
        version: next,
        builtinAudioKeys: pkg.builtinAudioKeys,
        // Keep an admin-uploaded thumbnail; otherwise take the package's.
        thumbnailUrl: game.thumbnailKey ? game.thumbnailUrl : (pkg.thumbnailUrl ?? game.thumbnailUrl),
      },
    });
    if (game.source === 'UPLOADED') {
      // Old version stays briefly reachable for players mid-session; storage
      // cleanup failures are not fatal.
      deleteGameVersion(game.slug, game.version).catch((e) => logger.warn('Old game version cleanup failed', { slug: game.slug, error: e?.message }));
    }
    await refreshCaches();
    res.json({ data: updated, package: { files: pkg.fileCount, bytes: pkg.totalBytes, skipped: pkg.skipped } });
  } catch (error) {
    sendControllerError(res, error);
  }
};

export const adminUpdateGame = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseId(req.params.id);
    const data = readMeta(req.body, true);
    const game = await prisma.game.update({ where: { id }, data: data as any }).catch((e: any) => {
      if (e?.code === 'P2025') throw notFound();
      throw e;
    });
    await refreshCaches();
    res.json({ data: game });
  } catch (error) {
    sendControllerError(res, error);
  }
};

export const adminDeleteGame = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseId(req.params.id);
    const game = await prisma.game.findUnique({ where: { id } });
    if (!game) throw notFound();
    await prisma.game.delete({ where: { id } });
    // Static-site games keep their files (they belong to the site deploy);
    // uploaded packages and all admin audio are removed from storage.
    deleteGameFiles(game.slug).catch((e) => logger.warn('Game file cleanup failed', { slug: game.slug, error: e?.message }));
    await refreshCaches();
    res.json({ message: 'Game deleted' });
  } catch (error) {
    sendControllerError(res, error);
  }
};

/** POST /api/admin/games/:id/thumbnail (multipart: file=<image>) */
export const adminUploadThumbnail = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseId(req.params.id);
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file || !IMAGE_TYPES[file.mimetype]) throw badRequest('Upload a PNG, JPG or WebP image (field "file")');
    if (file.size > 2 * 1024 * 1024) throw badRequest('Thumbnail must be under 2 MB');
    const game = await prisma.game.findUnique({ where: { id } });
    if (!game) throw notFound();
    const key = `games/${game.slug}/thumb-${Date.now()}.${IMAGE_TYPES[file.mimetype]}`;
    await putObject(key, file.buffer, file.mimetype, 'public, max-age=31536000, immutable');
    const updated = await prisma.game.update({ where: { id }, data: { thumbnailKey: key, thumbnailUrl: publicUrl(key) } });
    if (game.thumbnailKey) deleteObject(game.thumbnailKey).catch(() => undefined);
    await refreshCaches();
    res.json({ data: updated });
  } catch (error) {
    sendControllerError(res, error);
  }
};

/** PUT /api/admin/games/:id/audio/:slot (multipart: file=<audio>, volume, loop) */
export const adminUploadAudio = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseId(req.params.id);
    const slot = String(req.params.slot || '');
    if (!SLOT_RE.test(slot)) throw badRequest('Invalid audio slot');
    const file = (req as any).file as Express.Multer.File | undefined;
    const ext = file ? AUDIO_TYPES[file.mimetype] : undefined;
    if (!file || !ext) throw badRequest('Upload an MP3, OGG, WAV, M4A/AAC or WebM audio file (field "file")');
    const game = await prisma.game.findUnique({ where: { id } });
    if (!game) throw notFound();

    const volume = req.body.volume !== undefined ? Number(req.body.volume) : 1;
    if (!Number.isFinite(volume) || volume < 0 || volume > 1) throw badRequest('volume must be between 0 and 1');
    const loop = slot === 'music' ? true : req.body.loop === 'true' || req.body.loop === true;

    const safeSlot = slot.replace(/[^A-Za-z0-9_-]/g, '_');
    const key = `audio/${game.slug}/${safeSlot}-${Date.now()}.${ext}`;
    await putObject(key, file.buffer, file.mimetype, 'public, max-age=31536000, immutable');

    const previous = await prisma.gameAudio.findUnique({ where: { gameId_slot: { gameId: id, slot } } });
    const row = await prisma.gameAudio.upsert({
      where: { gameId_slot: { gameId: id, slot } },
      create: { gameId: id, slot, url: publicUrl(key), storageKey: key, mimeType: file.mimetype, sizeBytes: file.size, volume, loop, originalName: file.originalname?.slice(0, 120) },
      update: { url: publicUrl(key), storageKey: key, mimeType: file.mimetype, sizeBytes: file.size, volume, loop, originalName: file.originalname?.slice(0, 120) },
    });
    if (previous) deleteObject(previous.storageKey).catch(() => undefined);
    await refreshCaches();
    res.json({ data: row });
  } catch (error) {
    sendControllerError(res, error);
  }
};

/** PATCH /api/admin/games/:id/audio/:slot — volume / loop without re-uploading. */
export const adminUpdateAudio = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseId(req.params.id);
    const slot = String(req.params.slot || '');
    const data: { volume?: number; loop?: boolean } = {};
    if (req.body.volume !== undefined) {
      const v = Number(req.body.volume);
      if (!Number.isFinite(v) || v < 0 || v > 1) throw badRequest('volume must be between 0 and 1');
      data.volume = v;
    }
    if (req.body.loop !== undefined && slot !== 'music') data.loop = req.body.loop === true || req.body.loop === 'true';
    const row = await prisma.gameAudio.update({ where: { gameId_slot: { gameId: id, slot } }, data }).catch((e: any) => {
      if (e?.code === 'P2025') throw notFound('No audio in this slot');
      throw e;
    });
    await refreshCaches();
    res.json({ data: row });
  } catch (error) {
    sendControllerError(res, error);
  }
};

export const adminDeleteAudio = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = parseId(req.params.id);
    const slot = String(req.params.slot || '');
    const row = await prisma.gameAudio.findUnique({ where: { gameId_slot: { gameId: id, slot } } });
    if (!row) throw notFound('No audio in this slot');
    await prisma.gameAudio.delete({ where: { id: row.id } });
    deleteObject(row.storageKey).catch(() => undefined);
    await refreshCaches();
    res.json({ message: 'Audio removed' });
  } catch (error) {
    sendControllerError(res, error);
  }
};

// ─────────────────────────────────────────────────────────
// Game ads & rewards (open / game over / exit interstitials, continue offer)
// ─────────────────────────────────────────────────────────

const readGameAdSettings = async () => {
  const created = await ensureGameAdConfig();
  if (created) await bumpConfigVersion();
  const [placements, rewardRule, configRows] = await Promise.all([
    prisma.adPlacement.findMany({ where: { key: { in: [...GAME_PLACEMENT_KEYS] } } }),
    prisma.adRewardRule.findUnique({ where: { adType: GAME_CONTINUE_AD_TYPE } }),
    prisma.appConfig.findMany({ where: { key: { in: [...GAME_SETTING_KEYS, GAME_CONTINUE_AD_UNIT_CONFIG_KEY] } } }),
  ]);
  return {
    placements: GAME_PLACEMENT_KEYS.map((k) => placements.find((p) => p.key === k)).filter(Boolean),
    rewardRule,
    settings: gameSettingsFrom(configRows),
    continueAdUnitId: configRows.find((r) => r.key === GAME_CONTINUE_AD_UNIT_CONFIG_KEY)?.value ?? '',
  };
};

/** GET /api/admin/games/ad-settings */
export const adminGetGameAdSettings = async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json({ data: await readGameAdSettings() });
  } catch (error) {
    sendControllerError(res, error);
  }
};

const intIn = (value: unknown, name: string, min: number, max: number): number => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw badRequest(`${name} must be a whole number between ${min} and ${max}`);
  return n;
};

/**
 * PUT /api/admin/games/ad-settings
 * { placements?: { [key]: { enabled, intervalMin, intervalMax, cooldownSeconds, maxPerSession, skipFirstNActions } },
 *   rewardRule?: { enabled, coinsAwarded, dailyCapForType },
 *   settings?: { continuesPerRun, continueCountdownSeconds },
 *   continueAdUnitId?: string }
 */
export const adminUpdateGameAdSettings = async (req: Request, res: Response): Promise<void> => {
  try {
    await ensureGameAdConfig();
    const body = req.body ?? {};
    const writes: Prisma.PrismaPromise<unknown>[] = [];

    if (body.placements && typeof body.placements === 'object') {
      for (const [key, raw] of Object.entries(body.placements as Record<string, any>)) {
        if (!(GAME_PLACEMENT_KEYS as readonly string[]).includes(key)) throw badRequest(`Unknown placement ${key}`);
        const data: Prisma.AdPlacementUpdateInput = {};
        if (raw.enabled !== undefined) data.enabled = raw.enabled === true;
        if (raw.intervalMin !== undefined) data.intervalMin = intIn(raw.intervalMin, 'Every N (min)', 1, 100);
        if (raw.intervalMax !== undefined) data.intervalMax = intIn(raw.intervalMax, 'Every N (max)', 1, 100);
        if (raw.cooldownSeconds !== undefined) data.cooldownSeconds = intIn(raw.cooldownSeconds, 'Cooldown', 0, 86400);
        if (raw.maxPerSession !== undefined) data.maxPerSession = intIn(raw.maxPerSession, 'Max per session', 0, 100);
        if (raw.skipFirstNActions !== undefined) data.skipFirstNActions = intIn(raw.skipFirstNActions, 'Skip first', 0, 100);
        if (typeof data.intervalMin === 'number' && typeof data.intervalMax === 'number' && data.intervalMin > data.intervalMax) {
          throw badRequest('Every N (min) cannot be larger than (max)');
        }
        writes.push(prisma.adPlacement.update({ where: { key }, data }));
      }
    }

    if (body.rewardRule && typeof body.rewardRule === 'object') {
      const r = body.rewardRule;
      const data: Prisma.AdRewardRuleUpdateInput = {};
      if (r.enabled !== undefined) data.enabled = r.enabled === true;
      if (r.coinsAwarded !== undefined) data.coinsAwarded = intIn(r.coinsAwarded, 'Coins per continue ad', 0, 100000);
      if (r.dailyCapForType !== undefined) data.dailyCapForType = intIn(r.dailyCapForType, 'Daily rewarded cap', 0, 1000);
      writes.push(prisma.adRewardRule.update({ where: { adType: GAME_CONTINUE_AD_TYPE }, data }));
    }

    const upsertConfig = (key: string, value: string) =>
      prisma.appConfig.upsert({ where: { key }, update: { value }, create: { key, value } });

    if (body.settings && typeof body.settings === 'object') {
      for (const [name, f] of Object.entries(GAME_SETTING_FIELDS)) {
        const v = body.settings[name];
        if (v !== undefined) writes.push(upsertConfig(f.key, String(intIn(v, name, f.min, f.max))));
      }
    }

    if (body.continueAdUnitId !== undefined) {
      const unit = String(body.continueAdUnitId).trim();
      if (unit && !/^ca-app-pub-\d+\/\d+$/.test(unit)) throw badRequest('Ad unit id looks like ca-app-pub-1234567890/1234567890');
      writes.push(upsertConfig(GAME_CONTINUE_AD_UNIT_CONFIG_KEY, unit));
    }

    if (writes.length) {
      await prisma.$transaction(writes);
      await bumpConfigVersion();
    }
    res.json({ data: await readGameAdSettings() });
  } catch (error) {
    sendControllerError(res, error);
  }
};
