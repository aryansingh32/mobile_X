import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { addLedgerEntry } from './ledgerService';
import { addExp } from './expService';
import logger from '../utils/logger';

export const redisConnection = new IORedis(process.env.REDIS_URL || 'redis://localhost:6379/0', {
  maxRetriesPerRequest: null,
});

// Without a listener ioredis reports connection failures as unhandled 'error'
// events; log them through the structured logger instead.
redisConnection.on('error', (error) => {
  logger.warn('Redis connection error', { error: error?.message });
});

export const eventQueue = new Queue('reward-events', { connection: redisConnection as any });

// Lets the API be scaled out without every replica also running the queue
// consumer: set RUN_WORKERS=false on API-only instances.
const RUN_WORKERS = process.env.RUN_WORKERS !== 'false';

export const worker = RUN_WORKERS ? new Worker('reward-events', async job => {
  if (job.name === 'WATCH_COMPLETED') {
    const { userId, coinsEarned, xpEarned, clientIp, videoId } = job.data;
    logger.info(`Processing WATCH_COMPLETED for user ${userId}`);
    
    // Check if shadow banned (would be loaded from DB/Cache in real implementation)
    // Add ledger entry
    if (coinsEarned > 0) {
      await addLedgerEntry(userId, coinsEarned, 'WATCH_SHORTS', clientIp, undefined, videoId);
    }
    if (xpEarned > 0) {
      await addExp(userId, xpEarned);
    }
  }
}, { connection: redisConnection as any }) : null;

worker?.on('completed', job => {
  logger.info(`Job ${job.id} completed successfully`);
});

worker?.on('failed', (job, err) => {
  logger.error(`Job ${job?.id} failed:`, err);
});
