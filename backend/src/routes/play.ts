import { Router, Request, Response } from 'express';
import mime from 'mime-types';
import { getObject, normalizeKey } from '../services/storageService';
import logger from '../utils/logger';

/**
 * Serves uploaded game packages, thumbnails and audio straight from storage:
 *   GET /play/games/<slug>/v<version>/<path>
 *   GET /play/audio/<slug>/<file>
 * Used when STORAGE_PUBLIC_BASE_URL isn't set (local disk, private bucket).
 * With a public bucket/CDN URL configured the app loads from there instead.
 *
 * Mounted before helmet / CORS / rate limiting in index.ts: a game page loads
 * dozens of assets and runs inline scripts, which the API's CSP would block.
 */
const router = Router();

const ALLOWED_PREFIXES = ['games/', 'audio/'];

router.get('/{*path}', async (req: Request, res: Response) => {
  let key: string;
  try {
    key = normalizeKey(decodeURIComponent(req.path.replace(/^\/+/, '')));
  } catch {
    res.status(400).end();
    return;
  }
  if (!ALLOWED_PREFIXES.some((p) => key.startsWith(p))) {
    res.status(404).end();
    return;
  }
  if (key.endsWith('/')) key += 'index.html';

  try {
    const obj = await getObject(key);
    if (!obj) {
      res.status(404).end();
      return;
    }
    if (obj.etag && req.headers['if-none-match'] === obj.etag) {
      obj.body.destroy();
      res.status(304).end();
      return;
    }
    const type = obj.contentType || mime.lookup(key) || 'application/octet-stream';
    res.setHeader('Content-Type', /^text\/|javascript|json/.test(String(type)) && !/charset/.test(String(type)) ? `${type}; charset=utf-8` : String(type));
    if (obj.contentLength !== undefined) res.setHeader('Content-Length', String(obj.contentLength));
    if (obj.etag) res.setHeader('ETag', obj.etag);
    // Paths are versioned (v<version>/, timestamped audio), so they never change.
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    // The game runtime fetches audio with WebAudio from the game page.
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    obj.body.on('error', (e) => {
      logger.warn('Storage stream error', { key, error: e?.message });
      res.destroy(e);
    });
    obj.body.pipe(res);
  } catch (error: any) {
    logger.error('Failed to serve stored file', { key, error: error?.message });
    res.status(500).end();
  }
});

export default router;
