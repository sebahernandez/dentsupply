import './load-env.js';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import {
  WeekCloser,
  ConnectorRegistry,
  IngestionService,
  MAX_SYNC_ATTEMPTS,
  MatchingService,
  PrismaAuditLog,
  PrismaCatalogStore,
  RemapService,
  SourceRegistryService,
  StaffNotificationService,
  SubscriptionLifecycleService,
  SupplierNotificationService,
  SupplierSuspensionService,
  SyncExecutor,
  SyncRequestOutbox,
  SyncScheduler,
  defaultMapperRegistry,
} from '@dentsupply/catalog';
import {
  CredentialCipher,
  PublicConnector,
  ShopifyConnector,
  ShopifyCredentialService,
  ShopifyRefreshOutbox,
  ShopifyRefreshService,
  WooCommerceConnector,
  WooCommerceCredentialService,
} from '@dentsupply/integrations';
import {
  HttpRobotsPolicy,
  buildBotUserAgent,
  createEgressClient,
} from '@dentsupply/egress';
import {
  ListMaintenance,
  ListProcessingOutbox,
  ListProcessingService,
  VersionSearchOutbox,
  VersionSearchService,
  PdfJsReader,
  S3ObjectStorage,
  TesseractOcrEngine,
  loadS3StorageConfig,
} from '@dentsupply/ingestion';
import {
  CatalogSearchEngine,
  CatalogSearchRepository,
} from '@dentsupply/search';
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
import {
  CATALOG_REMAP_JOB,
  CATALOG_SCHEDULE_EVERY_MS,
  CATALOG_SCHEDULE_JOB,
  CATALOG_SCHEDULE_SCHEDULER_ID,
  handleCatalogRemapJob,
  handleCatalogScheduleJob,
} from './catalog-maintenance-jobs.js';
import { handleHealthJob } from './health-job.js';
import {
  CATALOG_DRAIN_EVERY_MS,
  CATALOG_DRAIN_JOB,
  CATALOG_DRAIN_SCHEDULER_ID,
  SHOPIFY_REFRESH_JOB,
  drainShopifyRefreshes,
  handleDrainOutboxesJob,
  handleShopifyRefreshJob,
} from './shopify-refresh-job.js';
import {
  INGESTION_DRAIN_EVERY_MS,
  INGESTION_DRAIN_JOB,
  INGESTION_DRAIN_SCHEDULER_ID,
  INGESTION_QUEUE,
  INGESTION_SWEEP_EVERY_MS,
  INGESTION_SWEEP_JOB,
  INGESTION_SWEEP_SCHEDULER_ID,
  PROCESS_LIST_JOB,
  SEARCH_VERSION_JOB,
  drainListRequests,
  drainVersionSearches,
  handleSearchVersionJob,
  handleIngestionSweepJob,
  handleProcessListJob,
} from './ingestion-jobs.js';
import { syncBackoffStrategy } from './sync-queue.js';
import { SmtpMailer, loadSmtpConfig } from './smtp-mailer.js';
import {
  SUBSCRIPTION_QUEUE,
  SUBSCRIPTION_SWEEP_EVERY_MS,
  SUBSCRIPTION_SWEEP_JOB,
  SUBSCRIPTION_SWEEP_SCHEDULER_ID,
  handleSubscriptionSweepJob,
} from './subscription-job.js';
import {
  ANALYTICS_CLOSE_EVERY_MS,
  ANALYTICS_CLOSE_JOB,
  ANALYTICS_CLOSE_SCHEDULER_ID,
  ANALYTICS_QUEUE,
  handleAnalyticsCloseJob,
} from './analytics-job.js';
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

// Catalog sync (tasks 06a, 7b): executes one attempt of a sync run. Files are
// read only from CATALOG_IMPORT_DIR. Retries follow HU-036: up to 5 attempts,
// exponential backoff with random variation (or Retry-After), transient errors
// only.
const prisma = createPrismaClient();
const catalogStore = new PrismaCatalogStore(prisma);
const catalogAudit = new PrismaAuditLog(prisma);
const catalogIngestion = new IngestionService({
  store: catalogStore,
  audit: catalogAudit,
  logger,
});
const catalogMatching = new MatchingService({
  prisma,
  audit: catalogAudit,
  logger,
});
const importDir = resolve(process.env.CATALOG_IMPORT_DIR ?? 'data/imports');
const webOrigin = process.env.WEB_ORIGIN ?? 'http://localhost:3000';

const mailer = new SmtpMailer(loadSmtpConfig());
// Every outbound call of the connectors goes through this client (HU-032):
// https only, no private ranges, DNS pinned, honest User-Agent.
const egress = createEgressClient({
  userAgent: buildBotUserAgent(webOrigin),
});
const sourceRegistry = new SourceRegistryService({
  prisma,
  store: catalogStore,
  logger,
});
// The Shopify (7c), WooCommerce (7d) and public-site (7e) connectors register
// here. A kind without a connector is acknowledged as skipped.
// Credentials are decrypted only here, with CREDENTIALS_ENCRYPTION_KEY (a
// missing or malformed key stops the worker at startup).
const credentials = new ShopifyCredentialService({
  prisma,
  store: catalogStore,
  cipher: CredentialCipher.fromEnv(process.env),
  egress,
});
const shopifyConnector = new ShopifyConnector({ credentials, egress });
const woocommerceConnector = new WooCommerceConnector({
  prisma,
  credentials: new WooCommerceCredentialService({
    prisma,
    cipher: CredentialCipher.fromEnv(process.env),
  }),
  egress,
});
const connectors = new ConnectorRegistry()
  .register('SHOPIFY', shopifyConnector)
  .register('WOOCOMMERCE', woocommerceConnector)
  // Public sites (HU-033): the executor's gate only lets an ACTIVE source with
  // current evidence reach it; it sends the egress client's fixed User-Agent.
  .register('PUBLIC', new PublicConnector({ prisma, egress }));
const syncExecutor = new SyncExecutor({
  prisma,
  store: catalogStore,
  ingestion: catalogIngestion,
  registry: sourceRegistry,
  notifier: new StaffNotificationService({
    prisma,
    store: catalogStore,
    mailer,
    audit: catalogAudit,
    logger,
  }),
  // The OWNERs hear about a store that revoked the integration (HU-032).
  supplierNotifier: new SupplierNotificationService({
    prisma,
    mailer,
    logger,
  }),
  connectors,
  robots: new HttpRobotsPolicy(egress),
  audit: catalogAudit,
  logger,
});
const shopifyRefresh = new ShopifyRefreshService({
  prisma,
  store: catalogStore,
  executor: syncExecutor,
  connector: shopifyConnector,
});
const shopifyRefreshOutbox = new ShopifyRefreshOutbox(prisma);
const remapService = new RemapService({
  store: catalogStore,
  mappers: defaultMapperRegistry(),
  audit: catalogAudit,
  logger,
});
const syncOutbox = new SyncRequestOutbox(prisma);
const syncScheduler = new SyncScheduler({
  prisma,
  queue: syncOutbox,
  kinds: () => connectors.kinds(),
});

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
    if (job.name === CATALOG_REMAP_JOB) {
      return handleCatalogRemapJob(job.data, {
        remap: (sourceId, options) =>
          remapService.remapSource(sourceId, options),
        runMatch: (sourceId) => catalogMatching.matchSource(sourceId),
      });
    }
    if (job.name === SHOPIFY_REFRESH_JOB) {
      return handleShopifyRefreshJob(
        job.data,
        {
          refresh: (requestId, attempt) =>
            shopifyRefresh.refresh(requestId, attempt),
          runMatch: (sourceId) => catalogMatching.matchSource(sourceId),
        },
        {
          attempt: job.attemptsMade + 1,
          maxAttempts: job.opts.attempts ?? MAX_SYNC_ATTEMPTS,
        },
      );
    }
    if (job.name === CATALOG_DRAIN_JOB) {
      return handleDrainOutboxesJob({
        drainSyncRequests: () => drainSyncRequests(syncOutbox, catalogQueue),
        drainRefreshes: () =>
          drainShopifyRefreshes(shopifyRefreshOutbox, catalogQueue),
      });
    }
    if (job.name === CATALOG_SCHEDULE_JOB) {
      return handleCatalogScheduleJob({
        tick: () => syncScheduler.tick(),
        drainSyncRequests: () => drainSyncRequests(syncOutbox, catalogQueue),
      });
    }
    if (job.name !== CATALOG_SYNC_JOB) {
      throw new Error(`Unknown catalog job: ${job.name}`);
    }
    return handleCatalogSyncJob(
      job.data,
      {
        importDir,
        execute: (request) => syncExecutor.execute(request),
        runMatch: (sourceId) => catalogMatching.matchSource(sourceId),
      },
      {
        attempt: job.attemptsMade + 1,
        maxAttempts: job.opts.attempts ?? MAX_SYNC_ATTEMPTS,
      },
    );
  },
  {
    connection,
    // One run at a time per worker; runs of one source are also serialized in the database.
    concurrency: 1,
    settings: { backoffStrategy: syncBackoffStrategy },
  },
);
// New connections and webhook refreshes are recorded in the database by the
// API; this hands them to the queue within seconds.
await catalogQueue.upsertJobScheduler(
  CATALOG_DRAIN_SCHEDULER_ID,
  { every: CATALOG_DRAIN_EVERY_MS },
  { name: CATALOG_DRAIN_JOB },
);
await catalogQueue.upsertJobScheduler(
  CATALOG_SCHEDULE_SCHEDULER_ID,
  { every: CATALOG_SCHEDULE_EVERY_MS },
  { name: CATALOG_SCHEDULE_JOB },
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

// List ingestion (HU-016..HU-023): extraction of private lists with
// deterministic parsers and local OCR (Tesseract on WebAssembly, Spanish
// model from node_modules). Nothing here talks to an external service except
// the private object storage the files already live in. One run at a time per
// worker: OCR is CPU-heavy and the 10-minute deadline is per list.
const s3Config = loadS3StorageConfig(process.env);
const listStorage = new S3ObjectStorage(s3Config);
if (s3Config.autoCreateBucket) await listStorage.ensureBucket();
const ocrEngine = new TesseractOcrEngine();
const listProcessing = new ListProcessingService({
  prisma,
  storage: listStorage,
  extractor: { ocr: ocrEngine, pdf: new PdfJsReader() },
  logger,
});
const listOutbox = new ListProcessingOutbox(prisma);
const listMaintenance = new ListMaintenance({
  prisma,
  storage: listStorage,
  logger,
});
// Offer search of confirmed list versions (HU-021): the same engine the API
// uses for /search, but run here, off the confirm request.
const versionSearchOutbox = new VersionSearchOutbox(prisma);
const versionSearch = new VersionSearchService({
  prisma,
  engine: new CatalogSearchEngine(new CatalogSearchRepository(prisma), prisma, {
    now: () => new Date(),
  }),
  logger,
});
const ingestionQueue = new Queue(INGESTION_QUEUE, { connection });
const ingestionWorker = new Worker(
  INGESTION_QUEUE,
  async (job) => {
    if (job.name === INGESTION_DRAIN_JOB) {
      const lists = await drainListRequests(listOutbox, ingestionQueue);
      const searches = await drainVersionSearches(
        versionSearchOutbox,
        ingestionQueue,
      );
      return { lists, searches };
    }
    if (job.name === INGESTION_SWEEP_JOB) {
      const result = await handleIngestionSweepJob({
        sweep: (now) => listMaintenance.sweep(now),
      });
      if (
        result.timedOut > 0 ||
        result.searchTimedOut > 0 ||
        result.filesDeleted > 0
      ) {
        logger.info(result, 'ingestion sweep done');
      }
      return result;
    }
    if (job.name === SEARCH_VERSION_JOB) {
      return handleSearchVersionJob(
        job.data,
        { process: (id, attempt) => versionSearch.process(id, attempt) },
        { attempt: job.attemptsMade + 1, maxAttempts: job.opts.attempts ?? 3 },
      );
    }
    if (job.name !== PROCESS_LIST_JOB) {
      throw new Error(`Unknown ingestion job: ${job.name}`);
    }
    return handleProcessListJob(
      job.data,
      { process: (id, attempt) => listProcessing.process(id, attempt) },
      {
        attempt: job.attemptsMade + 1,
        maxAttempts: job.opts.attempts ?? 3,
      },
    );
  },
  { connection, concurrency: 1 },
);
ingestionWorker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, errorName: err.name }, 'ingestion job failed');
});
await ingestionQueue.upsertJobScheduler(
  INGESTION_DRAIN_SCHEDULER_ID,
  { every: INGESTION_DRAIN_EVERY_MS },
  { name: INGESTION_DRAIN_JOB },
);
await ingestionQueue.upsertJobScheduler(
  INGESTION_SWEEP_SCHEDULER_ID,
  { every: INGESTION_SWEEP_EVERY_MS },
  { name: INGESTION_SWEEP_JOB },
);

// Subscription lifecycle (HU-040): every minute, expire what ended, reactivate
// what was renewed, warn the OWNERs 14 and 3 days ahead, and hand the full
// reconciliations the API requested to the catalog queue.
const subscriptions = new SubscriptionLifecycleService({
  prisma,
  store: catalogStore,
  suspension: new SupplierSuspensionService({
    store: catalogStore,
    audit: catalogAudit,
    logger,
  }),
  audit: catalogAudit,
  mailer,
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

// Aggregated analytics (HU-055): at week close only the distinct and
// appearance counts are persisted; HyperLogLog keys and salts are deleted.
const weekCloser = new WeekCloser({ redis: connection, prisma, logger });
const analyticsQueue = new Queue(ANALYTICS_QUEUE, { connection });
const analyticsWorker = new Worker(
  ANALYTICS_QUEUE,
  async (job) => {
    if (job.name !== ANALYTICS_CLOSE_JOB) {
      throw new Error(`Unknown analytics job: ${job.name}`);
    }
    const result = await handleAnalyticsCloseJob({
      closeFinishedWeeks: (now) => weekCloser.closeFinishedWeeks(now),
    });
    logger.info(result, 'analytics close done');
    return result;
  },
  { connection, concurrency: 1 },
);
analyticsWorker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, errorName: err.name }, 'analytics job failed');
});
await analyticsQueue.upsertJobScheduler(
  ANALYTICS_CLOSE_SCHEDULER_ID,
  { every: ANALYTICS_CLOSE_EVERY_MS },
  { name: ANALYTICS_CLOSE_JOB },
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
await ingestionWorker.waitUntilReady();
await analyticsWorker.waitUntilReady();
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
  await ingestionWorker.close();
  await ingestionQueue.close();
  await ocrEngine.close();
  await subscriptionWorker.close();
  await subscriptionQueue.close();
  await analyticsWorker.close();
  await analyticsQueue.close();
  await catalogQueue.close();
  await prisma.$disconnect();
  await healthQueue.close();
  connection.disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
