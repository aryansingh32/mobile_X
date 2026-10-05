// Must stay first — the Sentry SDK instruments http/express/pg at require
// time, so any import above it would be invisible to error + trace capture.
import './instrument';
import * as Sentry from '@sentry/node';

import express from 'express';
import crypto from 'crypto';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import dotenv from 'dotenv';
import promBundle from 'express-prom-bundle';
import hpp from 'hpp';
import prisma from './config/db';
import { redisConnection, worker as queueWorker, eventQueue } from './services/queueService';
import { globalLimiter } from './middlewares/securityMiddleware';
import { identifyRequester } from './middlewares/identifyMiddleware';
import logger from './utils/logger';
import { errorHandler } from './middlewares/errorMiddleware';
import { fraudDetectionMiddleware } from './middlewares/fraudMiddleware';
import { cacheMiddleware } from './middlewares/cacheMiddleware';
import { verifyApiSignature } from './middlewares/signatureMiddleware';
import playRoutes from './routes/play';
import gamesRoutes from './routes/games';
import { authenticate } from './middlewares/authMiddleware';

import authRoutes from './routes/auth';
import userRoutes from './routes/users';
import newsRoutes from './routes/news';
import shortsRoutes from './routes/shorts';
import adminRoutes from './routes/admin';
import offerwallRoutes from './routes/offerwall';
import walletRoutes from './routes/wallet';
import referralRoutes from './routes/referral';
import rewardsRoutes from './routes/rewards';
import configRoutes from './routes/config';
import telemetryRoutes from './routes/telemetry';
import affiliateRoutes from './routes/affiliate';
import { getMarqueeItems } from './controllers/configController';
import { startNewsIngestion } from './services/newsIngestionService';
import { startRetentionJob } from './services/retentionService';

import './services/queueService'; // Start BullMQ worker
import { ensureGameAdConfig } from './services/gameAdSettings';
import { bumpConfigVersion } from './controllers/configController';

dotenv.config();

if (process.env.NODE_ENV === 'production') {
  // GOOGLE_CLIENT_ID belongs here: authController passes it as the `audience`
  // to google-auth-library's verifyIdToken, and that library *skips* the
  // audience check entirely when audience is falsy — so a missing value
  // silently downgrades login to "accept an ID token minted for any Google
  // OAuth client" rather than failing loudly.
  const missingSecrets = ['JWT_SECRET', 'API_CLIENT_SECRET', 'GOOGLE_CLIENT_ID'].filter(key => !process.env[key]);
  if (missingSecrets.length > 0) {
    throw new Error(`Missing required production secrets: ${missingSecrets.join(', ')}`);
  }
}

const app = express();
const PORT = process.env.PORT || 5000;
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS || 1));
const allowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || 'http://localhost:5173,http://localhost:5000')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

// Uploaded games / audio served from storage. Deliberately ahead of helmet's
// CSP (games run inline scripts), CORS and the API rate limits (one game page
// pulls in dozens of assets). See routes/play.ts.
app.use('/play', playRoutes);

app.use(express.json({ limit: '10kb' })); // Limit body size to prevent payload overflow
app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin) || (allowedOrigins.length === 0 && process.env.NODE_ENV !== 'production')) {
      callback(null, true);
      return;
    }
    callback(new Error('Origin is not allowed by CORS'));
  },
  credentials: true,
}));
app.use(helmet());
app.use(compression()); // Gzip JSON responses — shorts/news/config payloads were going over the wire uncompressed
app.use(hpp()); // Protect against HTTP Parameter Pollution attacks

// Correlation ID — every log line for one request can now be tied together,
// and the value is echoed back so a user-reported failure can be traced.
app.use((req: any, res, next) => {
  const incoming = req.headers['x-request-id'];
  req.id = typeof incoming === 'string' && incoming.length <= 64 ? incoming : crypto.randomUUID();
  res.setHeader('x-request-id', req.id);
  // Ties a Sentry event back to the exact log lines for that request. Each
  // request already has its own Sentry isolation scope, so this doesn't leak
  // across concurrent requests.
  Sentry.setTag('request_id', req.id);
  next();
});

// Query strings can carry secrets — the offerwall postback authenticates with
// `?secret=...` (routes/offerwall.ts), and morgan's `:url` was writing that
// verbatim into logs/combined.log, which is then served to admins through
// GET /admin/logs. Redact known-sensitive params before anything is logged.
const SENSITIVE_QUERY_PARAMS = /^(secret|security_key|secure_key|signature|token|api_key|apikey|password)$/i;

morgan.token('safe-url', (req: any) => {
  const raw = req.originalUrl || req.url || '';
  const queryStart = raw.indexOf('?');
  if (queryStart === -1) return raw;

  const path = raw.slice(0, queryStart);
  const params = new URLSearchParams(raw.slice(queryStart + 1));
  for (const key of [...params.keys()]) {
    if (SENSITIVE_QUERY_PARAMS.test(key)) params.set(key, '[REDACTED]');
  }
  const redacted = params.toString();
  return redacted ? `${path}?${redacted}` : path;
});
morgan.token('request-id', (req: any) => req.id || '-');

app.use(morgan(
  ':remote-addr - :request-id ":method :safe-url HTTP/:http-version" :status :res[content-length] :response-time ms',
  { stream: { write: message => logger.info(message.trim()) } },
));

// Gate /metrics before the bundle registers its handler. express-prom-bundle
// serves it unauthenticated by default, which publishes the full route
// inventory, request volumes and error rates of the production API to anyone
// who asks. Prometheus scrapes it with `bearer_token` / `authorization`.
const METRICS_AUTH_TOKEN = process.env.METRICS_AUTH_TOKEN;
app.use((req, res, next) => {
  if (req.path !== '/metrics') return next();

  if (!METRICS_AUTH_TOKEN) {
    // Unset is fine locally (docker-compose scrapes over the host network);
    // in production, refusing to serve is safer than publishing.
    if (process.env.NODE_ENV === 'production') {
      res.status(404).end();
      return;
    }
    return next();
  }

  const provided = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const expected = METRICS_AUTH_TOKEN;
  const providedBuf = Buffer.from(provided);
  const expectedBuf = Buffer.from(expected);
  if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
    res.status(401).end();
    return;
  }
  return next();
});

const metricsMiddleware = promBundle({
  includeMethod: true,
  includePath: true,
  includeStatusCode: true,
  includeUp: true,
  promClient: {
    collectDefaultMetrics: {}
  }
});
app.use(metricsMiddleware);

// Must precede the limiters: it decodes the JWT (no DB) so they can bucket
// per account instead of per NAT'd IP, and so the token is verified once per
// request rather than again in fraudMiddleware.
app.use(identifyRequester);
app.use(globalLimiter); // Apply global rate limiting
app.use(fraudDetectionMiddleware);

const requireSignature = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const path = req.path;
  // Skip signature check for:
  // - The one genuine third-party webhook callback (no control over headers).
  //   NOT the whole /api/webhooks/offerwall/* prefix — /tasks and /complete
  //   under that same prefix are ordinary JWT-authenticated app endpoints
  //   (the mobile client calls them through the same signing axios instance
  //   as everything else) and must get the same HMAC/replay protection every
  //   other authenticated endpoint gets; only /postback is the real callback.
  // - SSV rewards endpoint (Google/Meta callback, no control over headers)
  // - Health check
  // - Auth endpoints called by the admin panel (browser-based, no HMAC headers)
  // - All admin routes (protected by admin JWT middleware instead)
  if (
    path === '/api/webhooks/offerwall/postback' ||
    path === '/api/rewards/ssv' ||
    path === '/api/health' ||
    path === '/api/auth/google' ||
    // Admin panel is a browser SPA with no HMAC signing — these are gated by
    // the admin-audience JWT (authenticateAdmin) instead.
    path.startsWith('/api/auth/admin') ||
    path.startsWith('/api/admin')
  ) {
    return next();
  }
  return verifyApiSignature(req, res, next);
};
app.use(requireSignature);

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/news', cacheMiddleware(300), newsRoutes);
// authenticate runs before the cache so a cache HIT can never bypass login
// (shorts can fall through to a quota-limited YouTube search).
app.use('/api/shorts', authenticate, cacheMiddleware(120), shortsRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/webhooks/offerwall', offerwallRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/referral', referralRoutes);
app.use('/api/rewards', rewardsRoutes);
app.use('/api/config', configRoutes);
app.use('/api/games', gamesRoutes);
app.use('/api/telemetry', telemetryRoutes);
app.use('/api/affiliate', affiliateRoutes);

// Unauthenticated (the marquee renders on the pre-login auth screen) but
// still HMAC-signed like every other client call — it is not in
// requireSignature's bypass list.
app.get('/api/marquee', cacheMiddleware(300), getMarqueeItems);

/**
 * Liveness + readiness. This used to return 200 unconditionally, so a
 * platform health check stayed green through a full Postgres or Redis
 * outage — the two dependencies without which essentially every route
 * either 500s or fails closed (see signatureMiddleware's nonce check).
 *
 * `?shallow=1` keeps a pure liveness probe available for callers that only
 * want to know the process is up.
 */
const HEALTH_CHECK_TIMEOUT_MS = 2000;

const withTimeout = async (op: Promise<unknown>, label: string): Promise<{ ok: boolean; error?: string }> => {
  try {
    await Promise.race([
      op,
      new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), HEALTH_CHECK_TIMEOUT_MS)),
    ]);
    return { ok: true };
  } catch (error: any) {
    return { ok: false, error: error?.message ?? 'unknown error' };
  }
};

app.get('/api/health', async (req, res) => {
  if (req.query.shallow) {
    res.json({ status: 'OK', message: 'Rewarded Engagement API is running.' });
    return;
  }

  const [database, redis] = await Promise.all([
    withTimeout(prisma.$queryRaw`SELECT 1`, 'database'),
    withTimeout(redisConnection.ping(), 'redis'),
  ]);

  const healthy = database.ok && redis.ok;
  if (!healthy) {
    logger.error('Health check failed', { database, redis });
  }

  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'OK' : 'DEGRADED',
    message: 'Rewarded Engagement API is running.',
    checks: { database, redis },
  });
});

// Captures unhandled route errors before our own handler formats a response.
// No-op when SENTRY_DSN is unset.
Sentry.setupExpressErrorHandler(app);

app.use(errorHandler);

const server = app.listen(Number(PORT), '0.0.0.0', () => {
  logger.info(`Server is running on port ${PORT}`);
  console.log(`Server is running on port ${PORT}`);
  // Game ad placements + the continue reward rule exist from the first boot,
  // so the app gets admin-tunable values without a seed run.
  ensureGameAdConfig()
    .then((created) => (created ? bumpConfigVersion() : undefined))
    .catch((e) => logger.warn('Game ad config bootstrap failed', { error: e?.message }));
  // Background jobs can be moved off API replicas with RUN_WORKERS=false.
  if (process.env.RUN_WORKERS !== 'false') {
    startNewsIngestion();
    startRetentionJob();
  }
});

// Drain in-flight requests and close connections on deploy/restart so Railway
// rolling deploys don't drop requests or leave jobs half-processed.
let shuttingDown = false;
const shutdown = (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, shutting down`);
  const forceExit = setTimeout(() => process.exit(1), 15_000);
  forceExit.unref();

  server.close(async () => {
    try {
      await queueWorker?.close();
      await eventQueue.close();
      await prisma.$disconnect();
      redisConnection.disconnect();
    } catch (error: any) {
      logger.error('Error during shutdown', { error: error?.message });
    }
    process.exit(0);
  });
};
// A stray rejected promise (fire-and-forget logging, a missed await) must be
// visible, not silent; it doesn't corrupt process state, so keep serving.
process.on('unhandledRejection', (reason: any) => {
  logger.error('Unhandled promise rejection', { error: reason?.message ?? String(reason), stack: reason?.stack });
  Sentry.captureException(reason);
});
// A synchronous throw that escaped every handler leaves the process in an
// unknown state: record it, then exit so Railway (restartPolicy ON_FAILURE)
// starts a clean instance.
process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception — exiting', { error: error?.message, stack: error?.stack });
  Sentry.captureException(error);
  void Sentry.flush(2000).finally(() => process.exit(1));
});
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
