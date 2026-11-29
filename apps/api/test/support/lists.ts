import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  ListProcessingService,
  PdfJsReader,
  VersionSearchService,
  type OfferSearchEngine,
  type VersionSearchOutcome,
  type ExtractorDeps,
  type ProcessOutcome,
} from '@dentsupply/ingestion';
import {
  CatalogSearchEngine,
  CatalogSearchRepository,
} from '@dentsupply/search';
import { FakeOcr } from '@dentsupply/ingestion/testing';
import type { OcrEngine } from '@dentsupply/ingestion';
import type { Actor } from './clinics.js';
import { WEB_ORIGIN, type TestApp } from './app.js';

export const fixturePath = (name: string) =>
  fileURLToPath(
    new URL(
      `../../../../packages/ingestion/test/fixtures/${name}`,
      import.meta.url,
    ),
  );
export const fixture = (name: string) => readFileSync(fixturePath(name));

/** The worker's processing use case, wired to the test app's database/storage. */
export function processor(
  t: TestApp,
  options: {
    ocr?: OcrEngine;
    timeoutMs?: number;
    extractor?: ExtractorDeps;
  } = {},
) {
  return new ListProcessingService({
    prisma: t.prisma,
    storage: t.storage,
    extractor: options.extractor ?? {
      ocr: options.ocr ?? new FakeOcr(),
      pdf: new PdfJsReader(),
    },
    now: () => t.clock.now(),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
}

/** What the worker does: drain the outbox and process each request once. */
export async function runWorker(
  t: TestApp,
  service: ListProcessingService = processor(t),
): Promise<ProcessOutcome[]> {
  const waiting = await t.prisma.listProcessingRequest.findMany({
    where: { enqueuedAt: null },
    orderBy: { createdAt: 'asc' },
  });
  const outcomes: ProcessOutcome[] = [];
  for (const request of waiting) {
    await t.prisma.listProcessingRequest.update({
      where: { id: request.id },
      data: { enqueuedAt: new Date() },
    });
    outcomes.push(await service.process(request.id));
  }
  return outcomes;
}

export function upload(
  actor: Actor,
  t: TestApp,
  file: { name: string; bytes: Uint8Array | Buffer | string },
  fields: Record<string, string> = {},
) {
  let req = t
    .http()
    .post('/lists')
    .set('Origin', WEB_ORIGIN)
    .set('Cookie', actor.cookie);
  for (const [key, value] of Object.entries(fields))
    req = req.field(key, value);
  return req.attach(
    'file',
    Buffer.isBuffer(file.bytes) ? file.bytes : Buffer.from(file.bytes),
    file.name,
  );
}

/** Uploads pasted text, runs the worker and returns the list id. */
export async function listFromText(
  actor: Actor,
  t: TestApp,
  text: string,
  name?: string,
): Promise<string> {
  const res = await actor
    .req('post', '/lists/text', name ? { text, name } : { text })
    .expect(201);
  await runWorker(t);
  return res.body.list.id as string;
}

export const csv = (...lines: string[]) => lines.join('\n');

/** The real catalog search, as the worker builds it. */
export const realEngine = (t: TestApp): OfferSearchEngine =>
  new CatalogSearchEngine(new CatalogSearchRepository(t.prisma), t.prisma, {
    now: () => t.clock.now(),
  });

export function searcher(
  t: TestApp,
  options: { engine?: OfferSearchEngine; timeoutMs?: number } = {},
) {
  return new VersionSearchService({
    prisma: t.prisma,
    engine: options.engine ?? realEngine(t),
    now: () => t.clock.now(),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
}

/** What the worker does with version searches: drain the outbox, run each. */
export async function runSearches(
  t: TestApp,
  service: VersionSearchService = searcher(t),
  attempt = { attempt: 1, maxAttempts: 3 },
): Promise<VersionSearchOutcome[]> {
  const waiting = await t.prisma.versionSearchRequest.findMany({
    where: { enqueuedAt: null },
    orderBy: { createdAt: 'asc' },
  });
  const outcomes: VersionSearchOutcome[] = [];
  for (const request of waiting) {
    await t.prisma.versionSearchRequest.update({
      where: { id: request.id },
      data: { enqueuedAt: new Date() },
    });
    outcomes.push(await service.process(request.id, attempt));
  }
  return outcomes;
}
