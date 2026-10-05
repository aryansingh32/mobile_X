import axios from 'axios';
import { useAppStore } from '../store/useAppStore';
import { Alert } from 'react-native';
import CryptoJS from 'crypto-js';

const BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:5000';
const API_CLIENT_SECRET = process.env.EXPO_PUBLIC_API_CLIENT_SECRET;
const MAX_GET_RETRIES = 2;
let lastRateLimitAlertAt = 0;

// The backend rejects any request whose signature doesn't match this secret
// (signatureMiddleware.ts), so a missing/mismatched value doesn't fail
// quietly — every API call breaks. Failing loudly at startup, matching the
// backend's own getRequiredSecret() behavior, is better than shipping a
// hardcoded fallback that silently becomes "the real secret" in every build
// that forgets to set this.
if (!API_CLIENT_SECRET) {
  throw new Error(
    'EXPO_PUBLIC_API_CLIENT_SECRET is not set. Set it in .env (and in the EAS build profile for release builds) — it must match the backend\'s API_CLIENT_SECRET exactly.'
  );
}

const apiClient = axios.create({
  baseURL: BASE_URL,
  timeout: 15000,
  headers: { 'Content-Type': 'application/json' },
});

const sortObjectKeys = (obj: any): any => {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(sortObjectKeys);
  return Object.keys(obj).sort().reduce((acc: any, key) => {
    acc[key] = sortObjectKeys(obj[key]);
    return acc;
  }, {});
};

/**
 * Deterministic serialization of the query string. MUST stay byte-identical
 * to canonicalQuery() in the backend (middlewares/signatureMiddleware.ts) —
 * if you change one, change the other or every request 401s.
 *
 * Neither side URL-encodes: Express has already decoded req.query by the time
 * it verifies, and we sign the raw values we hand to axios.
 */
const canonicalQuery = (params: any): string => {
  if (!params || typeof params !== 'object') return '';
  const parts: string[] = [];
  for (const key of Object.keys(params).sort()) {
    const value = params[key];
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) parts.push(`${key}=${String(item)}`);
    } else {
      parts.push(`${key}=${String(value)}`);
    }
  }
  return parts.join('&');
};

// Request interceptor — attach JWT and Request Signature
// The nonce only has to be unique (the backend rejects a reused one); it is
// not a secret, the HMAC is. CryptoJS.lib.WordArray.random needs
// crypto.getRandomValues, which React Native doesn't provide, so it threw and
// every request failed before being sent.
let nonceCounter = 0;
const makeNonce = (): string => {
  nonceCounter = (nonceCounter + 1) % 0x10000;
  let rand = '';
  for (let i = 0; i < 4; i++) rand += Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
  return `${rand}${Date.now().toString(16)}${nonceCounter.toString(16).padStart(4, '0')}`.slice(0, 64);
};

apiClient.interceptors.request.use((config) => {
  const token = useAppStore.getState().token;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  const timestamp = Date.now().toString();
  // Random bits + time + a per-process counter: a collision would surface as
  // a spurious "replay attack detected" 401, so uniqueness can't depend on
  // randomness alone.
  const nonce = makeNonce();
  config.headers['x-api-timestamp'] = timestamp;
  config.headers['x-api-nonce'] = nonce;

  // An empty object (including one whose fields are all undefined) signs as
  // '' — the backend sees an empty req.body and signs it that way.
  const serialized = config.data ? JSON.stringify(sortObjectKeys(config.data)) : '';
  const bodyString = serialized === '{}' ? '' : serialized;

  // The signature binds the method, path and query as well as the body, so a
  // captured signature can't be pointed at a different endpoint. Keep this
  // payload construction in lockstep with the backend's.
  const payload = [
    (config.method || 'get').toUpperCase(),
    config.url || '',
    canonicalQuery(config.params),
    bodyString,
    timestamp,
    nonce,
  ].join('\n');

  const signature = CryptoJS.HmacSHA256(payload, API_CLIENT_SECRET).toString(CryptoJS.enc.Hex);

  config.headers['x-api-signature'] = signature;

  return config;
});

// Response interceptor — handle 401 and 429, track connectivity
apiClient.interceptors.response.use(
  (response) => {
    if (useAppStore.getState().isOffline) useAppStore.getState().setOffline(false);
    return response;
  },
  (error) => {
    const originalConfig = error.config;
    if (error.response?.status === 401) {
      useAppStore.getState().logout();
    } else if (
      error.response?.status === 403 &&
      /banned/i.test(String(error.response?.data?.error ?? '')) &&
      useAppStore.getState().token
    ) {
      // authMiddleware answers every request from a banned (or deleted)
      // account with this 403. Without handling it the app stayed "signed in"
      // with every screen failing.
      useAppStore.getState().logout();
      Alert.alert('Signed out', String(error.response.data.error));
    } else if (error.response?.status === 429) {
      // Throttled: a burst of parallel requests all hitting 429 used to stack
      // one alert per request.
      if (Date.now() - lastRateLimitAlertAt > 30_000) {
        lastRateLimitAlertAt = Date.now();
        Alert.alert('Rate Limited', 'Too many requests. Please slow down.');
      }
    } else if (!error.response && !axios.isCancel(error)) {
      // No response at all — a genuine network failure, not a 4xx/5xx and
      // not an intentional abort.
      if (originalConfig && (originalConfig._retryCount ?? 0) < MAX_GET_RETRIES && originalConfig.method === 'get') {
        // Retry logic for network failures (only safe for idempotent GET requests).
        // Exponential backoff with jitter so a flaky connection doesn't hammer
        // the server with retries spaced exactly 1s apart.
        const attempt = (originalConfig._retryCount ?? 0) + 1;
        originalConfig._retryCount = attempt;
        const delay = Math.min(500 * 2 ** (attempt - 1), 4000) + Math.random() * 250;
        return new Promise((resolve) => {
          setTimeout(() => resolve(apiClient(originalConfig)), delay);
        });
      }
      // Retries exhausted (or not a retryable GET) — surface this as an
      // app-wide "offline" signal rather than just letting the caller's own
      // catch handler swallow it silently, which was previously the only
      // outcome (see NoInternetScreen, now wired up off this flag).
      useAppStore.getState().setOffline(true);
    }
    return Promise.reject(error);
  }
);

export default apiClient;
