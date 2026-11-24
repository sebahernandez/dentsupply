import { parseArgs } from 'node:util';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import {
  CATALOG_QUEUE,
  CATALOG_SYNC_JOB,
  catalogSyncPayloadSchema,
} from './catalog-sync-job.js';

// Usage: pnpm --filter @dentsupply/worker catalog:enqueue --source <id> --file items.json
const { values } = parseArgs({
  options: { source: { type: 'string' }, file: { type: 'string' } },
});

const payload = catalogSyncPayloadSchema.safeParse({
  sourceId: values.source,
  file: values.file,
});
if (!payload.success) {
  process.stderr.write(
    'Usage: catalog:enqueue --source <sourceId (uuid)> --file <name inside CATALOG_IMPORT_DIR>\n',
  );
  process.exit(1);
}

const connection = new Redis(
  process.env.REDIS_URL ?? 'redis://localhost:6379',
  {
    maxRetriesPerRequest: null,
  },
);
const queue = new Queue(CATALOG_QUEUE, { connection });
const job = await queue.add(CATALOG_SYNC_JOB, payload.data, {
  attempts: 3,
  backoff: { type: 'exponential', delay: 30_000 },
  removeOnComplete: 100,
  removeOnFail: 500,
});
process.stdout.write(
  `${JSON.stringify({ queued: job.id, ...payload.data })}\n`,
);
await queue.close();
connection.disconnect();
