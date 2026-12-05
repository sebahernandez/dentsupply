import { randomUUID } from 'node:crypto';
import { expect, type Page } from '@playwright/test';
import pg from 'pg';
import { signedInUser, type TestUser } from './app';
import { seedList, setVersionSearch, type SeedItem } from './lists';

// Fictitious data for the comparison tests (HU-043..HU-050). Like the lists
// tests, the stored search of each version item is written where the worker
// writes it; here it is hand-built (not read from the catalog) so every price,
// level, supplier, tax status and variant is exactly what the test needs.
// Suppliers are created per test, so their contact channels are private to it.
// Comparing, approving, selecting and every other action go through the real
// UI and the real API.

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

export type ChannelKind = 'WHATSAPP' | 'EMAIL' | 'PHONE' | 'PRODUCT_PAGE';

export interface TestSupplier {
  id: string;
  name: string;
}

let counter = 0;
const unique = () => `${Date.now().toString(36)}${(counter += 1)}`;

/** A supplier with its registered contact channels. */
export async function seedSupplier(
  label: string,
  channels: [ChannelKind, string][] = [],
): Promise<TestSupplier> {
  const name = `${label} ${unique()}`;
  const id = randomUUID();
  await withClient(async (client) => {
    await client.query(
      `INSERT INTO suppliers (id, name, kind, "updatedAt")
       VALUES ($1, $2, 'EXTERNAL'::"SupplierKind", now())`,
      [id, name],
    );
    for (const [kind, value] of channels) {
      await client.query(
        `INSERT INTO supplier_contact_channels (id, "supplierId", kind, value)
         VALUES (gen_random_uuid(), $1, $2::"ContactChannelKind", $3)`,
        [id, kind, value],
      );
    }
  });
  return { id, name };
}

export const hoursAgo = (hours: number) =>
  new Date(Date.now() - hours * 3_600_000).toISOString();

type Level = 'EXACT' | 'POSSIBLE' | 'ALTERNATIVE' | null;

export interface OfferInput {
  supplier: TestSupplier;
  title: string;
  level?: Level;
  price?: string | null;
  currency?: string | null;
  taxStatus?: 'INCLUDED' | 'EXCLUDED' | 'UNKNOWN';
  packType?: string | null;
  unitsPerPack?: number | null;
  unitType?: string | null;
  code?: string | null;
  brand?: string | null;
  stale?: boolean;
  verifiedAt?: string | null;
  shipping?: string | null;
  /** Leave the supplier id out, as a search stored before task 09a did. */
  withoutSupplierId?: boolean;
}

/** One stored offer, with everything the comparison AND the screens read. */
export function offer(input: OfferInput) {
  const level = input.level === undefined ? 'EXACT' : input.level;
  const stale = input.stale ?? false;
  return {
    publicationId: randomUUID(),
    ...(input.withoutSupplierId ? {} : { supplierId: input.supplier.id }),
    supplierName: input.supplier.name,
    sourceName: 'Catálogo de pruebas',
    dataOrigin: 'SUPPLIER_STORE',
    title: input.title,
    code: input.code ?? null,
    brand: input.brand ?? null,
    level,
    preselectable: level === 'EXACT',
    evidence:
      level === null
        ? null
        : {
            rule:
              level === 'EXACT'
                ? 'ATTRIBUTES_COMPLETE'
                : level === 'POSSIBLE'
                  ? 'ATTRIBUTES_PARTIAL'
                  : 'SAME_CATEGORY',
            matchedFields: [
              {
                field: level === 'ALTERNATIVE' ? 'category' : 'brand',
                publicationValue: 'Marca Prueba',
                variantValue: 'Marca Prueba',
              },
            ],
          },
    differences:
      level === 'POSSIBLE'
        ? [{ key: 'shade', label: 'Tono: la fuente no lo declara' }]
        : [],
    price: input.price === undefined ? '10000' : input.price,
    currency:
      input.currency === undefined
        ? input.price === null
          ? null
          : 'CLP'
        : input.currency,
    taxStatus: input.taxStatus ?? 'INCLUDED',
    pricePerUnit: null,
    pack: {
      packType: input.packType === undefined ? 'caja' : input.packType,
      unitsPerPack: input.unitsPerPack ?? null,
      unitType: input.unitType ?? null,
      contentPerUnit: null,
    },
    stock: { state: 'CONFIRMED', availability: 'AVAILABLE' },
    shipping: input.shipping ?? null,
    verifiedAt: input.verifiedAt === undefined ? hoursAgo(2) : input.verifiedAt,
    stale,
    contact: { message: 'Hola', channels: [] },
  };
}

type StoredOffer = ReturnType<typeof offer>;

export const variantGroup = (
  name: string,
  offers: StoredOffer[],
  id: string = randomUUID(),
) => ({
  kind: 'VARIANT' as const,
  id,
  name,
  brand: { slug: 'marca-prueba', name: 'Marca Prueba' },
  line: 'Línea Prueba',
  category: { key: 'resina', name: 'Resina compuesta' },
  attributes: [],
  offers,
});

export const unclassifiedGroup = (title: string, offers: StoredOffer[]) => ({
  kind: 'UNCLASSIFIED' as const,
  id: randomUUID(),
  label: 'sin clasificar' as const,
  title,
  brand: null,
  offers,
});

export const alternativeGroup = (name: string, offers: StoredOffer[]) => ({
  kind: 'ALTERNATIVE' as const,
  level: 'ALTERNATIVE' as const,
  preselectable: false,
  warningKey: 'catalog.alternative.not_clinically_equivalent',
  id: randomUUID(),
  name,
  brand: { slug: 'otra-marca', name: 'Otra Marca' },
  line: 'Otra línea',
  category: { key: 'resina', name: 'Resina compuesta' },
  attributes: [],
  alternativeTo: [],
  offers,
});

type Group =
  ReturnType<typeof variantGroup> | ReturnType<typeof unclassifiedGroup>;

/** The stored result of one item, in the shape the worker saves. */
export function storedSearch(
  text: string,
  results: Group[],
  alternatives: ReturnType<typeof alternativeGroup>[] = [],
  searchedAt: Date = new Date(),
) {
  const total = results.length + alternatives.length;
  return {
    outcome: 'RESULTS',
    total,
    query: { text, by: 'DESCRIPTION' },
    view: {
      page: 1,
      pageSize: 20,
      total,
      totalPages: 1,
      results,
      alternatives: {
        warningKey: 'catalog.alternative.not_clinically_equivalent',
        items: alternatives,
      },
      facets: { brands: [], attributes: [] },
      coverage: 'complete',
      partialSources: [],
    },
    searchedAt: searchedAt.toISOString(),
  };
}

export const noResults = (text: string) => ({
  outcome: 'NO_RESULTS',
  total: 0,
  query: { text, by: 'DESCRIPTION' },
  view: null,
  searchedAt: new Date().toISOString(),
});

export interface ComparableItem extends SeedItem {
  /** Stored result; omitted = the search of this item FAILED. */
  search?: ReturnType<typeof storedSearch> | ReturnType<typeof noResults>;
}

export interface ComparableList {
  user: TestUser;
  listId: string;
}

/**
 * A confirmed version 1 (confirmed through the real UI) whose offer search
 * finished: DONE when every item has a result, PARTIAL when one failed.
 */
export async function comparableList(
  page: Page,
  prefix: string,
  items: ComparableItem[],
  name = 'Lista para comparar',
): Promise<ComparableList> {
  const user = await signedInUser(page, prefix);
  const listId = await seedList(user.email, {
    status: 'READY_FOR_REVIEW',
    name,
    items: items.map(({ search, ...item }) => {
      void search;
      return item;
    }),
  });
  await page.goto(`/lists/${listId}`);
  await page.getByRole('button', { name: 'Confirmar lista completa' }).click();
  await expect(page).toHaveURL(new RegExp(`/lists/${listId}/versions/1$`));
  await storeSearch(listId, items);
  await page.reload();
  return { user, listId };
}

/** What the worker does: writes each item result and closes the search. */
export async function storeSearch(
  listId: string,
  items: ComparableItem[],
  searchedAt = new Date(),
): Promise<void> {
  const failed = items.some((item) => item.search === undefined);
  await setVersionSearch(
    listId,
    1,
    { status: failed ? 'PARTIAL' : 'DONE', searchedAt },
    items.map((item, index) => ({
      position: index + 1,
      status: item.search === undefined ? 'FAILED' : 'DONE',
      ...(item.search === undefined ? {} : { search: item.search }),
      searchedAt,
    })),
  );
}

/** Sets only the status of the version search (to simulate a refresh). */
export async function setSearchStatus(
  listId: string,
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'PARTIAL' | 'FAILED',
): Promise<void> {
  await withClient((client) =>
    client.query(
      `UPDATE product_list_versions SET "searchStatus" = $2::"VersionSearchStatus"
       WHERE "listId" = $1 AND number = 1`,
      [listId, status],
    ),
  );
}

/** Rows the comparison keeps, to prove what was (not) stored. */
export async function countRows(
  table: 'comparison_runs' | 'rfq_drafts' | 'comparison_selections',
  listId: string,
): Promise<number> {
  return withClient(async (client) => {
    const sql =
      table === 'comparison_runs'
        ? 'SELECT count(*)::int AS n FROM comparison_runs WHERE "listId" = $1'
        : table === 'rfq_drafts'
          ? `SELECT count(*)::int AS n FROM rfq_drafts d
             JOIN comparison_runs r ON r.id = d."runId" WHERE r."listId" = $1`
          : `SELECT count(*)::int AS n FROM comparison_selections s
             JOIN comparison_runs r ON r.id = s."runId" WHERE r."listId" = $1`;
    const result = await client.query<{ n: number }>(sql, [listId]);
    return result.rows[0]!.n;
  });
}

/** Compares version 1 through the UI and waits for the result screen. */
export async function compareVersion(page: Page, listId: string) {
  await page.goto(`/lists/${listId}/versions/1`);
  await page.getByRole('button', { name: 'Comparar esta versión' }).click();
  await expect(page).toHaveURL(
    new RegExp(`/lists/${listId}/comparisons/[0-9a-f-]{36}$`),
  );
  await expect(page.getByTestId('strategies')).toBeVisible();
}

/** Records the links the page opens (nothing leaves the browser). */
export async function captureOpenedLinks(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const opened: string[] = [];
    (window as unknown as { __opened: string[] }).__opened = opened;
    window.open = (url?: string | URL) => {
      opened.push(String(url));
      return null;
    };
  });
}

export const openedLinks = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __opened?: string[] }).__opened ?? [],
  );
