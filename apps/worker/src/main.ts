import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';

const redisUrl = process.env.REDIS_URL ?? 'redis://localhost:6379';

// BullMQ workers require maxRetriesPerRequest to be null.
const connection = new Redis(redisUrl, { maxRetriesPerRequest: null });

const healthQueue = new Queue('health', { connection });

const healthWorker = new Worker(
  'health',
  async (job) => {
    console.log(`[worker] processed job ${job.id} (${job.name})`);
  },
  { connection },
);

healthWorker.on('failed', (job, err) => {
  console.error(`[worker] job ${job?.id} failed: ${err.message}`);
});

await healthWorker.waitUntilReady();
console.log('[worker] connected to Redis');

// Enqueue one example job so a fresh start shows the pipeline working.
await healthQueue.add('ping', { at: new Date().toISOString() });

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[worker] received ${signal}, shutting down`);
  await healthWorker.close();
  await healthQueue.close();
  connection.disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
