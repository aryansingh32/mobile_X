/**
 * Sentry initialisation.
 *
 * MUST be the very first import in src/index.ts — the SDK patches http,
 * express and the pg/ioredis clients at require time, so anything imported
 * before this is left uninstrumented.
 *
 * Entirely inert when SENTRY_DSN is unset, so local development and any
 * deployment that hasn't configured Sentry behave exactly as before.
 */
import dotenv from 'dotenv';
import * as Sentry from '@sentry/node';
import { scrubEvent } from './utils/sentryScrub';

// index.ts also calls dotenv.config(), but that runs *after* its import
// block — and this module reads SENTRY_DSN at import time, which is earlier.
// Loading here too (it's idempotent and never overwrites already-set vars)
// is what makes a DSN from a local .env actually take effect.
dotenv.config();

const dsn = process.env.SENTRY_DSN;

export const sentryEnabled = Boolean(dsn);

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV || 'development',
    release: process.env.RAILWAY_GIT_COMMIT_SHA || process.env.SENTRY_RELEASE,

    // Performance tracing is sampled — full tracing on a request-heavy ad
    // backend is expensive and rarely worth it. 0 disables it entirely.
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE || 0.05),

    // Don't ship request bodies by default: they contain auth payloads,
    // device fingerprints and reward claims.
    sendDefaultPii: false,

    beforeSend: scrubEvent,
  });
}

export default Sentry;
