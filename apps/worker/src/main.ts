import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { createLogger } from '@dentsupply/logger';
import { handleHealthJob } from './health-job.js';

const logger = createLogger({ service: 'worker' });
const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

// BullMQ workers require maxRetriesPerRequest to be null.
const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });

const healthQueue = new Queue('health', { connection });

const healthWorker = new Worker(
  'health',
  async (job) => {
    const result = handleHealthJob(job);
    logger.info(result, 'job processed');
    return result;
  },
  { connection },
);

healthWorker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, err }, 'job failed');
});

await healthWorker.waitUntilReady();
logger.info('connected to Redis');

// Enqueue one example job so a fresh start shows the pipeline working.
await healthQueue.add('ping', { at: new Date().toISOString() });

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  await healthWorker.close();
  await healthQueue.close();
  connection.disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
