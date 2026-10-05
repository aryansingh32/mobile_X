import cron from 'node-cron';
import prisma from '../config/db';
import { redisConnection } from './queueService';
import logger from '../utils/logger';

/**
 * High-volume event tables (ad lifecycle events are ~3-6 rows per ad view)
 * had no retention at all. Purged in small batches so a first run against a
 * large backlog doesn't hold a long lock.
 */
const AD_EVENT_RETENTION_DAYS = Number(process.env.AD_EVENT_RETENTION_DAYS || 60);
const ACTIVITY_EVENT_RETENTION_DAYS = Number(process.env.ACTIVITY_EVENT_RETENTION_DAYS || 30);
const BATCH_SIZE = 5000;
const MAX_BATCHES = 200;

const purgeInBatches = async (table: 'AdEvent' | 'UserActivityEvent', column: string, days: number): Promise<number> => {
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    // table/column are fixed literals from the call sites above, never user input.
    const deleted = await prisma.$executeRawUnsafe(
      `DELETE FROM "${table}" WHERE id IN (
         SELECT id FROM "${table}" WHERE "${column}" < NOW() - make_interval(days => $1::int) LIMIT ${BATCH_SIZE}
       )`,
      Math.max(1, Math.floor(days)),
    );
    total += deleted;
    if (deleted < BATCH_SIZE) break;
  }
  return total;
};

export const runRetention = async (): Promise<void> => {
  // Several API instances may run this cron; only one should do the work.
  const gotLock = await redisConnection.set('lock:retention', '1', 'EX', 3600, 'NX');
  if (gotLock === null) return;

  try {
    const adEvents = await purgeInBatches('AdEvent', 'timestamp', AD_EVENT_RETENTION_DAYS);
    const activity = await purgeInBatches('UserActivityEvent', 'createdAt', ACTIVITY_EVENT_RETENTION_DAYS);
    logger.info('Retention purge complete', { adEvents, activity });
  } catch (error: any) {
    logger.error('Retention purge failed', { error: error?.message });
  }
};

export const startRetentionJob = (): void => {
  // 03:30 server time, daily — low-traffic window.
  cron.schedule('30 3 * * *', () => {
    runRetention().catch((error) => logger.error('Retention job crashed', { error: error?.message }));
  });
};
