import { PrismaClient } from '@prisma/client';

declare global {
  var __prisma: PrismaClient | undefined;
}

/**
 * Prisma's default pool is num_cpus * 2 + 1 — about 3-5 connections on a small
 * Railway instance, shared by every request, the fraud middleware, telemetry
 * and the queue worker. Under real concurrency requests queue on the pool and
 * fail with P2024 timeouts. Set explicitly unless DATABASE_URL already does.
 * Keep DB_CONNECTION_LIMIT x replicas below Postgres max_connections.
 */
const withPoolSettings = (url: string | undefined): string | undefined => {
  if (!url || /[?&]connection_limit=/.test(url)) return url;
  const limit = Number(process.env.DB_CONNECTION_LIMIT || 20);
  const poolTimeout = Number(process.env.DB_POOL_TIMEOUT_SECONDS || 15);
  return `${url}${url.includes('?') ? '&' : '?'}connection_limit=${limit}&pool_timeout=${poolTimeout}`;
};

const prisma =
  global.__prisma ||
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    datasources: {
      db: {
        url: withPoolSettings(process.env.DATABASE_URL) as string,
      },
    },
  });

// Prevent hot-reload from creating multiple Prisma Client instances
if (process.env.NODE_ENV !== 'production') {
  global.__prisma = prisma;
}

export default prisma;
