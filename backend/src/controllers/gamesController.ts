import { Request, Response } from 'express';
import prisma from '../config/db';
import { sendControllerError } from '../utils/errorResponse';
import { invalidateCache } from '../middlewares/cacheMiddleware';
import { putObject, deleteObject, publicUrl } from '../services/storageService';
import { storeGamePackage, deleteGameVersion, deleteGameFiles, SLUG_RE } from '../services/gamePackageService';
import logger from '../utils/logger';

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

export const STANDARD_SLOTS = ['music', 'tap', 'start', 'jump', 'score', 'coin', 'hit', 'shoot', 'explode', 'powerup', 'win', 'lose', 'levelup', 'gameover'];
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
