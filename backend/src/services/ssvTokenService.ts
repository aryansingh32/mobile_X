import crypto from 'crypto';
import { getRequiredSecret } from '../config/secrets';

/**
 * Server-issued AdMob SSV `custom_data`.
 *
 * custom_data used to be composed by the client as `userId:deviceId:adType`.
 * Google signs the callback, but it signs whatever string the client supplied,
 * so a modified client could name any user (credit an alias account) or any
 * adType. The server now mints this value: the app asks for one right before
 * it builds an ad request, and the SSV callback only trusts the userId/adType
 * carried inside a token whose HMAC verifies.
 *
 * Key derivation deliberately does NOT use API_CLIENT_SECRET — that value
 * ships inside the app bundle.
 */
const TOKEN_VERSION = 'v2';
// Preloaded ads live up to ~1h before they expire; leave headroom for that.
export const SSV_TOKEN_TTL_SECONDS = 2 * 60 * 60;

const key = (): Buffer =>
  crypto.createHash('sha256').update(`ssv-token:${getRequiredSecret('JWT_SECRET')}`).digest();

const sign = (body: string): string =>
  crypto.createHmac('sha256', key()).update(body).digest('hex').slice(0, 32);

export const sanitizeDeviceId = (deviceId: unknown): string => {
  if (typeof deviceId !== 'string') return 'null';
  const clean = deviceId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  return clean || 'null';
};

export const issueSsvCustomData = (userId: number, adType: string, deviceId: unknown): string => {
  const exp = Math.floor(Date.now() / 1000) + SSV_TOKEN_TTL_SECONDS;
  const body = [TOKEN_VERSION, userId, adType, sanitizeDeviceId(deviceId), exp].join(':');
  return `${body}:${sign(body)}`;
};

export interface VerifiedSsvToken {
  userId: number;
  adType: string;
  deviceId: string;
}

export const isSsvToken = (customData: string): boolean => customData.startsWith(`${TOKEN_VERSION}:`);

/** Returns the trusted claims, or null if the token is forged, malformed or expired. */
export const verifySsvCustomData = (customData: string): VerifiedSsvToken | null => {
  const parts = customData.split(':');
  if (parts.length !== 6 || parts[0] !== TOKEN_VERSION) return null;
  const [, uStr, adType, deviceId, expStr, sig] = parts as [string, string, string, string, string, string];

  const expected = sign(parts.slice(0, 5).join(':'));
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  const userId = Number(uStr);
  const exp = Number(expStr);
  if (!Number.isInteger(userId) || userId <= 0) return null;
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;
  return { userId, adType, deviceId };
};
