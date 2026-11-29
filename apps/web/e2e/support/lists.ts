import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import pg from 'pg';
import { WEB_ORIGIN } from './app';

// Fictitious data for the private lists tests (HU-016..HU-023). The Playwright
// web server only runs the API, not the worker, so the states the worker would
// produce (extracted items, failures, search results) are written straight
// into the database, exactly where the worker writes them. Everything the
// user does afterwards goes through the real UI and the real API.

const databaseUrl =
  process.env.E2E_DATABASE_URL ??
  'postgresql://dentsupply:dentsupply@localhost:5432/dentsupply_web_e2e';

async function withClient<T>(
  run: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

export interface SeedReason {
  code: string;
  status?: 'OPEN' | 'RESOLVED';
  detail?: Record<string, unknown>;
}

export interface SeedItem {
  description: string;
  quantity?: string | null;
  unit?: string | null;
  brand?: string | null;
  code?: string | null;
  source?: 'EXTRACTED' | 'MANUAL';
  reasons?: SeedReason[];
  rawText?: string;
  location?: Record<string, unknown>;
}

export interface SeedList {
  name?: string;
  status: 'UPLOADED' | 'PROCESSING' | 'READY_FOR_REVIEW' | 'FAILED';
  format?: 'XLSX' | 'CSV' | 'PDF' | 'JPG' | 'PNG' | 'WEBP' | 'TEXT';
  filename?: string | null;
  items?: SeedItem[];
  /** Unreadable parts of the document (HU-023). */
  warnings?: { page: number | null; resolved?: boolean }[];
  failure?: { code: string; reference: string };
  progress?: { done: number; total: number; unit: 'pages' | 'rows' };
  notices?: { code: string; sheet: string; reason: string }[];
}

const reasonJson = (reason: SeedReason) => ({
  code: reason.code,
  status: reason.status ?? 'OPEN',
  ...(reason.detail ? { detail: reason.detail } : {}),
});

/** Inserts a list of `ownerEmail` in the state the worker would leave it. */
export async function seedList(
  ownerEmail: string,
  list: SeedList,
): Promise<string> {
  return withClient(async (client) => {
    const id = randomUUID();
    const owner = await client.query<{ id: string }>(
      'SELECT id FROM users WHERE email = $1',
      [ownerEmail],
    );
    const ownerId = owner.rows[0]!.id;
    await client.query(
      `INSERT INTO product_lists (id, "ownerId", name, status, format, "originalFilename",
         "sizeBytes", "storageKey", "progressDone", "progressTotal", "progressUnit",
         "failureCode", "failureReference", notices, "updatedAt")
       VALUES ($1, $2, $3, $4::"ProductListStatus", $5::"ListFileFormat", $6, 2048, $7,
         $8, $9, $10, $11, $12, $13::jsonb, now())`,
      [
        id,
        ownerId,
        list.name ?? 'Pedido de noviembre',
        list.status,
        list.format ?? 'CSV',
        list.filename === undefined ? 'pedido.csv' : list.filename,
        `lists/${ownerId}/${id}/original`,
        list.progress?.done ?? null,
        list.progress?.total ?? null,
        list.progress?.unit ?? null,
        list.failure?.code ?? null,
        list.failure?.reference ?? null,
        JSON.stringify(list.notices ?? []),
      ],
    );
    await insertItems(client, id, list.items ?? []);
    for (const warning of list.warnings ?? []) {
      await client.query(
        `INSERT INTO product_list_warnings (id, "listId", code, page, "resolvedAt")
         VALUES ($1, $2, 'UNREADABLE_PAGE', $3, $4)`,
        [randomUUID(), id, warning.page, warning.resolved ? new Date() : null],
      );
    }
    return id;
  });
}

async function insertItems(
  client: pg.Client,
  listId: string,
  items: SeedItem[],
): Promise<void> {
  let position = 0;
  for (const item of items) {
    position += 1;
    const source = item.source ?? 'EXTRACTED';
    const reasons = (item.reasons ?? []).map(reasonJson);
    const content = {
      description: item.description,
      quantity: item.quantity ?? null,
      unit: item.unit ?? null,
      brand: item.brand ?? null,
      code: item.code ?? null,
      presentation: {},
      reasons,
    };
    await client.query(
      `INSERT INTO product_list_items (id, "listId", position, source, description,
         quantity, unit, brand, code, reasons, extracted, evidence, "updatedAt")
       VALUES ($1, $2, $3, $4::"ListItemSource", $5, $6, $7, $8, $9, $10::jsonb,
         $11::jsonb, $12::jsonb, now())`,
      [
        randomUUID(),
        listId,
        position,
        source,
        item.description,
        item.quantity ?? null,
        item.unit ?? null,
        item.brand ?? null,
        item.code ?? null,
        JSON.stringify(reasons),
        source === 'EXTRACTED' ? JSON.stringify(content) : null,
        source === 'EXTRACTED'
          ? JSON.stringify({
              rawText: item.rawText ?? item.description,
              location: item.location ?? { type: 'LINE', line: position },
            })
          : null,
      ],
    );
  }
}

/** What the worker does when it finishes reading: items in, status READY. */
export async function finishProcessing(
  listId: string,
  items: SeedItem[],
): Promise<void> {
  await withClient(async (client) => {
    await insertItems(client, listId, items);
    await client.query(
      `UPDATE product_lists SET status = 'READY_FOR_REVIEW', "progressDone" = NULL,
         "progressTotal" = NULL, "progressUnit" = NULL, "updatedAt" = now()
       WHERE id = $1`,
      [listId],
    );
  });
}

export async function setProgress(
  listId: string,
  done: number,
  total: number,
): Promise<void> {
  await withClient((client) =>
    client.query(
      `UPDATE product_lists SET "progressDone" = $2, "progressTotal" = $3, "updatedAt" = now()
       WHERE id = $1`,
      [listId, done, total],
    ),
  );
}

/** The stored state of a draft item, to prove what was (not) saved. */
export async function itemRow(
  listId: string,
  position: number,
): Promise<{
  description: string;
  quantity: string | null;
  deleted: boolean;
  version: number;
  source: string;
}> {
  return withClient(async (client) => {
    const result = await client.query<{
      description: string;
      quantity: string | null;
      deletedAt: Date | null;
      version: number;
      source: string;
    }>(
      `SELECT description, quantity::text AS quantity, "deletedAt", version, source::text AS source
       FROM product_list_items WHERE "listId" = $1 AND position = $2`,
      [listId, position],
    );
    const row = result.rows[0]!;
    return {
      description: row.description,
      quantity: row.quantity === null ? null : String(Number(row.quantity)),
      deleted: row.deletedAt !== null,
      version: row.version,
      source: row.source,
    };
  });
}

export async function listStatus(listId: string): Promise<string | null> {
  return withClient(async (client) => {
    const result = await client.query<{ status: string }>(
      'SELECT status::text AS status FROM product_lists WHERE id = $1',
      [listId],
    );
    return result.rows[0]?.status ?? null;
  });
}

export interface SeedSearchItem {
  position: number;
  status: 'PENDING' | 'DONE' | 'FAILED';
  /** The stored result (see `searchRecord`); omitted keeps what is there. */
  search?: unknown;
  searchedAt?: Date | null;
}

/** What the worker does for a version: item results and the version status. */
export async function setVersionSearch(
  listId: string,
  number: number,
  version: {
    status: 'PENDING' | 'RUNNING' | 'DONE' | 'PARTIAL' | 'FAILED';
    failureReference?: string | null;
    searchedAt?: Date | null;
  },
  items: SeedSearchItem[],
): Promise<void> {
  await withClient(async (client) => {
    const row = await client.query<{ id: string }>(
      'SELECT id FROM product_list_versions WHERE "listId" = $1 AND number = $2',
      [listId, number],
    );
    const versionId = row.rows[0]!.id;
    for (const item of items) {
      await client.query(
        `UPDATE product_list_version_items
           SET "searchStatus" = $3::"ItemSearchStatus",
               search = COALESCE($4::jsonb, search),
               "searchedAt" = COALESCE($5, "searchedAt")
         WHERE "versionId" = $1 AND position = $2`,
        [
          versionId,
          item.position,
          item.status,
          item.search === undefined ? null : JSON.stringify(item.search),
          item.searchedAt ?? null,
        ],
      );
    }
    await client.query(
      `UPDATE product_list_versions
         SET "searchStatus" = $2::"VersionSearchStatus",
             "searchFailureReference" = $3,
             "searchedAt" = COALESCE($4, "searchedAt")
       WHERE id = $1`,
      [
        versionId,
        version.status,
        version.failureReference ?? null,
        version.searchedAt ?? null,
      ],
    );
  });
}

export async function versionSearchStatus(
  listId: string,
  number: number,
): Promise<string> {
  return withClient(async (client) => {
    const result = await client.query<{ status: string }>(
      `SELECT "searchStatus"::text AS status FROM product_list_versions
       WHERE "listId" = $1 AND number = $2`,
      [listId, number],
    );
    return result.rows[0]!.status;
  });
}

/**
 * A stored item result built from a real catalog search of the signed-in
 * user: the same shape the worker saves (the engine's first page).
 */
export async function searchRecord(
  page: Page,
  text: string,
  searchedAt: Date,
): Promise<unknown> {
  const answer = await page.request.post('/api/search', {
    headers: { origin: WEB_ORIGIN },
    data: { query: text },
  });
  expect(answer.status()).toBe(200);
  const { quota, historyEntryId, ...view } = (await answer.json()) as Record<
    string,
    unknown
  >;
  void quota;
  void historyEntryId;
  const total = view.total as number;
  return {
    outcome: total > 0 ? 'RESULTS' : 'NO_RESULTS',
    total,
    query: { text, by: 'DESCRIPTION' },
    view,
    searchedAt: searchedAt.toISOString(),
  };
}

/** Pointer to the signed-in user's lists through the API (to prove privacy). */
export async function apiStatus(page: Page, path: string): Promise<number> {
  return (await page.request.get(`/api${path}`)).status();
}
