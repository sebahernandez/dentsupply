import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  IngestionService,
  MatchingService,
  PrismaAuditLog,
  PrismaCatalogStore,
} from '@dentsupply/catalog';
import { createPrismaClient } from '@dentsupply/db';
import { createLogger } from '@dentsupply/logger';
import { resolve } from 'node:path';
import {
  CATALOG_MATCH_JOB,
  CATALOG_QUEUE,
  CATALOG_SYNC_JOB,
  handleCatalogMatchJob,
  handleCatalogSyncJob,
} from './catalog-sync-job.js';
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

// Catalog sync (task 06a): executes one sync run of a FILE_IMPORT source.
// Files are read only from CATALOG_IMPORT_DIR.
const prisma = createPrismaClient();
const catalogIngestion = new IngestionService({
  store: new PrismaCatalogStore(prisma),
  audit: new PrismaAuditLog(prisma),
  logger,
});
const catalogMatching = new MatchingService({
  prisma,
  audit: new PrismaAuditLog(prisma),
  logger,
});
const importDir = resolve(process.env.CATALOG_IMPORT_DIR ?? 'data/imports');

const catalogWorker = new Worker(
  CATALOG_QUEUE,
  async (job) => {
    if (job.name === CATALOG_MATCH_JOB) {
      return handleCatalogMatchJob(job.data, {
        runMatch: (scope) =>
          scope.sourceId
            ? catalogMatching.matchSource(scope.sourceId)
            : catalogMatching.matchAll(),
      });
    }
    if (job.name !== CATALOG_SYNC_JOB) {
      throw new Error(`Unknown catalog job: ${job.name}`);
    }
    return handleCatalogSyncJob(job.data, {
      importDir,
      runSync: (sourceId, feed) => catalogIngestion.runSync(sourceId, feed),
      runMatch: (sourceId) => catalogMatching.matchSource(sourceId),
    });
  },
  // One run at a time per worker; runs of one source are also serialized in the database.
  { connection, concurrency: 1 },
);

catalogWorker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, errorName: err.name }, 'catalog job failed');
});

healthWorker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, err }, 'job failed');
});

await healthWorker.waitUntilReady();
await catalogWorker.waitUntilReady();
logger.info('connected to Redis');

// Enqueue one example job so a fresh start shows the pipeline working.
await healthQueue.add('ping', { at: new Date().toISOString() });

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  await healthWorker.close();
  await catalogWorker.close();
  await prisma.$disconnect();
  await healthQueue.close();
  connection.disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
