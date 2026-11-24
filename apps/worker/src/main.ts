import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  IngestionService,
  MatchingService,
  PrismaAuditLog,
  PrismaCatalogStore,
  SubscriptionLifecycleService,
  SupplierSuspensionService,
  SyncRequestOutbox,
} from '@dentsupply/catalog';
import { cleanupSearchData, createPrismaClient } from '@dentsupply/db';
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
import { SmtpMailer, loadSmtpConfig } from './smtp-mailer.js';
import {
  SUBSCRIPTION_QUEUE,
  SUBSCRIPTION_SWEEP_EVERY_MS,
  SUBSCRIPTION_SWEEP_JOB,
  SUBSCRIPTION_SWEEP_SCHEDULER_ID,
  handleSubscriptionSweepJob,
} from './subscription-job.js';
import { drainSyncRequests } from './sync-request-queue.js';
import {
  SEARCH_CLEANUP_EVERY_MS,
  SEARCH_CLEANUP_JOB,
  SEARCH_CLEANUP_SCHEDULER_ID,
  SEARCH_QUEUE,
  handleSearchCleanupJob,
} from './search-cleanup-job.js';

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

const catalogQueue = new Queue(CATALOG_QUEUE, { connection });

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
      // The Shopify (7c) and WooCommerce (7d) connectors plug in here; until
      // then a reconciliation request is acknowledged as skipped.
    });
  },
  // One run at a time per worker; runs of one source are also serialized in the database.
  { connection, concurrency: 1 },
);

// Retention of the anonymous search state (HU-001, HU-002): IP hashes older
// than 30 days and pending queries older than 24 hours are deleted hourly.
const searchQueue = new Queue(SEARCH_QUEUE, { connection });
const searchWorker = new Worker(
  SEARCH_QUEUE,
  async (job) => {
    if (job.name !== SEARCH_CLEANUP_JOB) {
      throw new Error(`Unknown search job: ${job.name}`);
    }
    const result = await handleSearchCleanupJob({
      cleanup: (now) => cleanupSearchData(prisma, now),
    });
    logger.info(result, 'search cleanup done');
    return result;
  },
  { connection, concurrency: 1 },
);
searchWorker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, errorName: err.name }, 'search job failed');
});
await searchQueue.upsertJobScheduler(
  SEARCH_CLEANUP_SCHEDULER_ID,
  { every: SEARCH_CLEANUP_EVERY_MS },
  { name: SEARCH_CLEANUP_JOB },
);

// Subscription lifecycle (HU-040): every minute, expire what ended, reactivate
// what was renewed, warn the OWNERs 14 and 3 days ahead, and hand the full
// reconciliations the API requested to the catalog queue.
const catalogStore = new PrismaCatalogStore(prisma);
const catalogAudit = new PrismaAuditLog(prisma);
const syncOutbox = new SyncRequestOutbox(prisma);
const subscriptions = new SubscriptionLifecycleService({
  prisma,
  store: catalogStore,
  suspension: new SupplierSuspensionService({
    store: catalogStore,
    audit: catalogAudit,
    logger,
  }),
  audit: catalogAudit,
  mailer: new SmtpMailer(loadSmtpConfig()),
  reconciliation: syncOutbox,
  logger,
});
const subscriptionQueue = new Queue(SUBSCRIPTION_QUEUE, { connection });
const subscriptionWorker = new Worker(
  SUBSCRIPTION_QUEUE,
  async (job) => {
    if (job.name !== SUBSCRIPTION_SWEEP_JOB) {
      throw new Error(`Unknown subscription job: ${job.name}`);
    }
    const result = await handleSubscriptionSweepJob({
      sweep: (now) => subscriptions.sweep(now),
      drainSyncRequests: () => drainSyncRequests(syncOutbox, catalogQueue),
    });
    logger.info(result, 'subscription sweep done');
    return result;
  },
  { connection, concurrency: 1 },
);
subscriptionWorker.on('failed', (job, err) => {
  logger.error(
    { jobId: job?.id, errorName: err.name },
    'subscription job failed',
  );
});
await subscriptionQueue.upsertJobScheduler(
  SUBSCRIPTION_SWEEP_SCHEDULER_ID,
  { every: SUBSCRIPTION_SWEEP_EVERY_MS },
  { name: SUBSCRIPTION_SWEEP_JOB },
);

catalogWorker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, errorName: err.name }, 'catalog job failed');
});

healthWorker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, err }, 'job failed');
});

await healthWorker.waitUntilReady();
await catalogWorker.waitUntilReady();
await searchWorker.waitUntilReady();
await subscriptionWorker.waitUntilReady();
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
  await searchWorker.close();
  await searchQueue.close();
  await subscriptionWorker.close();
  await subscriptionQueue.close();
  await catalogQueue.close();
  await prisma.$disconnect();
  await healthQueue.close();
  connection.disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
