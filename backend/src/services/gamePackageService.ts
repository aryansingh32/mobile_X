import AdmZip from 'adm-zip';
import mime from 'mime-types';
import { putObject, deletePrefix, publicUrl } from './storageService';

/**
 * Turns an uploaded game zip into a playable, versioned folder in storage.
 *
 * Package format (what the admin panel asks for):
 *  - a .zip whose root (or single top-level folder) contains index.html
 *  - all assets referenced with relative paths (js/, assets/, ...)
 *  - optional thumbnail.png / thumbnail.jpg at the root
 * The ReelGames mobile runtime (games/sdk/reelgames.js) is injected into
 * index.html automatically, so any HTML5 game gets the phone viewport,
 * fit-to-screen, pause/mute, on-screen controls config and admin audio.
 */

const MB = 1024 * 1024;
export const GAME_ZIP_MAX_BYTES = Number(process.env.GAME_ZIP_MAX_MB || 80) * MB;
const MAX_FILES = Number(process.env.GAME_ZIP_MAX_FILES || 3000);
const MAX_UNPACKED_BYTES = Number(process.env.GAME_ZIP_MAX_UNPACKED_MB || 300) * MB;
const MAX_FILE_BYTES = 60 * MB;

const ALLOWED_EXT = new Set([
  'html', 'htm', 'js', 'mjs', 'css', 'json', 'xml', 'txt', 'md', 'fnt', 'atlas', 'csv', 'tmx', 'tsx', 'plist', 'map',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico',
  'mp3', 'ogg', 'oga', 'wav', 'm4a', 'aac', 'webm', 'mp4',
  'ttf', 'otf', 'woff', 'woff2', 'eot',
  'wasm', 'bin', 'glsl', 'frag', 'vert', 'skel',
]);

const SDK_URL = () => process.env.GAMES_SDK_URL || 'https://games-9up.pages.dev/sdk/reelgames.js';

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;

export type PackageResult = {
  entryUrl: string;
  fileCount: number;
  totalBytes: number;
  builtinAudioKeys: string[];
  thumbnailUrl: string | null;
  skipped: string[];
};

const badRequest = (message: string) => Object.assign(new Error(message), { statusCode: 400 });

type Entry = { path: string; data: Buffer };

/** Reads and validates the zip; returns files relative to the game root. */
export const readGameZip = (zipBuffer: Buffer): { files: Entry[]; skipped: string[] } => {
  if (zipBuffer.length > GAME_ZIP_MAX_BYTES) throw badRequest(`Zip is larger than ${GAME_ZIP_MAX_BYTES / MB} MB`);
  let zip: AdmZip;
  try {
    zip = new AdmZip(zipBuffer);
  } catch {
    throw badRequest('Not a valid zip file');
  }
  const entries = zip.getEntries().filter((e) => !e.isDirectory);
  if (entries.length === 0) throw badRequest('The zip is empty');
  if (entries.length > MAX_FILES) throw badRequest(`Too many files (max ${MAX_FILES})`);

  // Zip-bomb guard using the declared sizes before inflating anything.
  const declared = entries.reduce((sum, e) => sum + (e.header.size || 0), 0);
  if (declared > MAX_UNPACKED_BYTES) throw badRequest(`Unpacked size exceeds ${MAX_UNPACKED_BYTES / MB} MB`);

  const names = entries
    .map((e) => e.entryName.replace(/\\/g, '/'))
    .filter((n) => !n.startsWith('__MACOSX/') && !n.split('/').some((p) => p.startsWith('.')));

  // Accept either index.html at the root or a single wrapping folder.
  let prefix = '';
  if (!names.includes('index.html')) {
    const tops = new Set(names.map((n) => n.split('/')[0]));
    const only = tops.size === 1 ? [...tops][0] : null;
    if (only && names.includes(`${only}/index.html`)) prefix = `${only}/`;
    else throw badRequest('index.html must be at the top level of the zip (or inside a single folder)');
  }

  const files: Entry[] = [];
  const skipped: string[] = [];
  let total = 0;
  for (const e of entries) {
    const name = e.entryName.replace(/\\/g, '/');
    if (name.startsWith('__MACOSX/') || name.split('/').some((p) => p.startsWith('.'))) continue;
    if (prefix && !name.startsWith(prefix)) continue;
    const rel = name.slice(prefix.length);
    if (!rel || rel.split('/').some((p) => p === '..' || p === '')) {
      skipped.push(name);
      continue;
    }
    const ext = (rel.split('.').pop() || '').toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      skipped.push(rel);
      continue;
    }
    const data = e.getData();
    if (data.length > MAX_FILE_BYTES) throw badRequest(`${rel} is larger than ${MAX_FILE_BYTES / MB} MB`);
    total += data.length;
    if (total > MAX_UNPACKED_BYTES) throw badRequest(`Unpacked size exceeds ${MAX_UNPACKED_BYTES / MB} MB`);
    files.push({ path: rel, data });
  }
  if (!files.some((f) => f.path === 'index.html')) throw badRequest('index.html is missing');
  return { files, skipped };
};

/** Adds the ReelGames runtime as the first script of the page (idempotent). */
export const injectSdk = (html: string, slug: string): string => {
  if (/sdk\/reelgames\.js/.test(html)) {
    // Already present (e.g. a game exported from this repo): just tag the slug.
    return html.replace(/<script([^>]*sdk\/reelgames\.js[^>]*)>/, (m, attrs) =>
      /data-game=/.test(attrs) ? m : `<script${attrs} data-game="${slug}">`);
  }
  const tag = `<script src="${SDK_URL()}" data-game="${slug}"></script>`;
  const charset = html.match(/<meta[^>]*charset[^>]*>/i);
  if (charset && charset.index !== undefined && charset.index < 1500) {
    const at = charset.index + charset[0].length;
    return html.slice(0, at) + '\n' + tag + html.slice(at);
  }
  const head = html.match(/<head[^>]*>/i) || html.match(/<html[^>]*>/i);
  if (head && head.index !== undefined) {
    const at = head.index + head[0].length;
    return html.slice(0, at) + '\n<meta charset="utf-8">\n' + tag + html.slice(at);
  }
  return `<meta charset="utf-8">\n${tag}\n${html}`;
};

/** Sound keys the game loads itself, so the admin can replace them. */
export const scanBuiltinAudioKeys = (files: { path: string; data: Buffer }[]): string[] => {
  const keys = new Set<string>();
  const re = /load\.audio\(\s*['"]([A-Za-z0-9_\-. ]{1,64})['"]/g;
  for (const f of files) {
    if (!/\.(js|mjs|html?)$/i.test(f.path) || f.data.length > 8 * MB) continue;
    const text = f.data.toString('utf8');
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) && keys.size < 200) if (m[1]) keys.add(m[1]);
  }
  return [...keys].sort();
};

const contentTypeFor = (p: string): string => {
  const t = mime.lookup(p);
  if (!t) return 'application/octet-stream';
  return /^(text\/|application\/(javascript|json|xml))/.test(t) ? `${t}; charset=utf-8` : t;
};

/** Uploads a validated package under games/<slug>/v<version>/. */
export const storeGamePackage = async (slug: string, version: number, zipBuffer: Buffer): Promise<PackageResult> => {
  if (!SLUG_RE.test(slug)) throw badRequest('Invalid slug');
  const { files, skipped } = readGameZip(zipBuffer);
  const base = `games/${slug}/v${version}`;
  const immutable = 'public, max-age=31536000, immutable';

  const builtinAudioKeys = scanBuiltinAudioKeys(files);
  let totalBytes = 0;
  const queue = files.map((f) => {
    let data = f.data;
    if (f.path === 'index.html') data = Buffer.from(injectSdk(f.data.toString('utf8'), slug), 'utf8');
    totalBytes += data.length;
    return { key: `${base}/${f.path}`, data, type: contentTypeFor(f.path) };
  });

  // Upload with bounded concurrency; on failure remove the partial version.
  try {
    const CONCURRENCY = 8;
    for (let i = 0; i < queue.length; i += CONCURRENCY) {
      await Promise.all(queue.slice(i, i + CONCURRENCY).map((q) => putObject(q.key, q.data, q.type, immutable)));
    }
  } catch (error) {
    await deletePrefix(base).catch(() => undefined);
    throw error;
  }

  const thumb = files.find((f) => /^thumbnail\.(png|jpe?g|webp)$/i.test(f.path));
  return {
    entryUrl: publicUrl(`${base}/index.html`),
    fileCount: files.length,
    totalBytes,
    builtinAudioKeys,
    thumbnailUrl: thumb ? publicUrl(`${base}/${thumb.path}`) : null,
    skipped,
  };
};

export const deleteGameVersion = (slug: string, version: number) => deletePrefix(`games/${slug}/v${version}`);
export const deleteGameFiles = async (slug: string) => {
  await deletePrefix(`games/${slug}`);
  await deletePrefix(`audio/${slug}`);
};
