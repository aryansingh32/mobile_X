import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { Readable } from 'stream';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import logger from '../utils/logger';

/**
 * Object storage for admin-uploaded game packages, thumbnails and audio.
 *
 * Two drivers behind one interface:
 *  - "s3": any S3-compatible bucket (Cloudflare R2, Railway buckets, AWS S3).
 *    Configure STORAGE_DRIVER=s3, S3_BUCKET, S3_REGION (R2: "auto"),
 *    S3_ENDPOINT (R2 / Railway), S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY.
 *  - "local": files on disk under STORAGE_LOCAL_DIR (dev, or a Railway volume).
 *
 * Public URLs: when STORAGE_PUBLIC_BASE_URL is set (e.g. an R2 custom domain
 * or public bucket URL) files are served straight from there. Otherwise the
 * API serves them itself at <PUBLIC_API_URL>/play/<key> (routes/play.ts).
 */

export type StoredObject = {
  body: Readable;
  contentType?: string | undefined;
  contentLength?: number | undefined;
  etag?: string | undefined;
};

const driver = (process.env.STORAGE_DRIVER || 'local').toLowerCase();
const LOCAL_DIR = path.resolve(process.env.STORAGE_LOCAL_DIR || path.join(process.cwd(), 'storage'));
const BUCKET = process.env.S3_BUCKET || '';

let s3: S3Client | null = null;
const getS3 = (): S3Client => {
  if (!s3) {
    if (!BUCKET) throw new Error('S3_BUCKET is not configured');
    const config: ConstructorParameters<typeof S3Client>[0] = {
      region: process.env.S3_REGION || 'auto',
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    };
    if (process.env.S3_ENDPOINT) config.endpoint = process.env.S3_ENDPOINT;
    if (process.env.S3_ACCESS_KEY_ID) {
      config.credentials = { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '' };
    }
    s3 = new S3Client(config);
  }
  return s3;
};

/** Keys are always relative, slash-separated, without "..". */
export const normalizeKey = (key: string): string => {
  const parts = key.replace(/\\/g, '/').split('/').filter((p) => p && p !== '.');
  if (parts.some((p) => p === '..')) throw Object.assign(new Error('Invalid storage key'), { statusCode: 400 });
  return parts.join('/');
};

const localPath = (key: string): string => {
  const full = path.resolve(LOCAL_DIR, normalizeKey(key));
  if (!full.startsWith(LOCAL_DIR + path.sep)) throw Object.assign(new Error('Invalid storage key'), { statusCode: 400 });
  return full;
};

export const putObject = async (key: string, body: Buffer, contentType: string, cacheControl?: string): Promise<void> => {
  key = normalizeKey(key);
  if (driver === 's3') {
    await getS3().send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: body,
      ContentType: contentType,
      ...(cacheControl ? { CacheControl: cacheControl } : {}),
    }));
    return;
  }
  const file = localPath(key);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, body);
};

export const getObject = async (key: string): Promise<StoredObject | null> => {
  key = normalizeKey(key);
  if (driver === 's3') {
    try {
      const out = await getS3().send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
      return {
        body: out.Body as Readable,
        contentType: out.ContentType,
        contentLength: out.ContentLength,
        etag: out.ETag,
      };
    } catch (error: any) {
      if (error?.name === 'NoSuchKey' || error?.$metadata?.httpStatusCode === 404) return null;
      throw error;
    }
  }
  const file = localPath(key);
  try {
    const stat = await fsp.stat(file);
    if (!stat.isFile()) return null;
    return { body: fs.createReadStream(file), contentLength: stat.size, etag: `"${stat.size}-${stat.mtimeMs}"` };
  } catch {
    return null;
  }
};

/** Deletes every object whose key starts with `prefix/`. */
export const deletePrefix = async (prefix: string): Promise<number> => {
  prefix = normalizeKey(prefix) + '/';
  if (driver === 's3') {
    let deleted = 0;
    let token: string | undefined;
    do {
      const page = await getS3().send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, ...(token ? { ContinuationToken: token } : {}) }));
      const keys = (page.Contents || []).map((o) => ({ Key: o.Key! }));
      if (keys.length) {
        await getS3().send(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: keys, Quiet: true } }));
        deleted += keys.length;
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return deleted;
  }
  const dir = localPath(prefix);
  await fsp.rm(dir, { recursive: true, force: true });
  return 0;
};

export const deleteObject = async (key: string): Promise<void> => {
  key = normalizeKey(key);
  if (driver === 's3') {
    await getS3().send(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: [{ Key: key }], Quiet: true } }));
    return;
  }
  await fsp.rm(localPath(key), { force: true });
};

/** Public URL a client (app WebView / admin panel) can load the object from. */
export const publicUrl = (key: string): string => {
  key = normalizeKey(key);
  const base = (process.env.STORAGE_PUBLIC_BASE_URL || '').replace(/\/+$/, '');
  if (base) return `${base}/${key}`;
  const api = (process.env.PUBLIC_API_URL || '').replace(/\/+$/, '');
  if (!api) logger.warn('PUBLIC_API_URL is not set; storage URLs will be relative');
  return `${api}/play/${key}`;
};

export const storageDriver = driver;
