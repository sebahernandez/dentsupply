import { randomUUID } from 'node:crypto';
import type { Actor } from './clinics.js';
import type { TestApp } from './app.js';

/** An offer as the stored search of a version holds it (OfferView). */
export interface SeedOffer {
  publicationId: string;
  supplierId: string;
  supplierName: string;
  sourceName: string;
  title: string | null;
  code: string | null;
  brand: string | null;
  level: 'EXACT' | 'POSSIBLE' | 'ALTERNATIVE' | null;
  price: string | null;
  currency: string | null;
  taxStatus: 'INCLUDED' | 'EXCLUDED' | 'UNKNOWN';
  pack: {
    packType: string | null;
    unitsPerPack: number | null;
    unitType: string | null;
  };
  stock: { state: string; availability: string | null };
  shipping: string | null;
  verifiedAt: string | null;
  stale: boolean;
  [extra: string]: unknown;
}

/** A supplier fixture: a stable id and display name. */
export const supplier = (name: string) => ({
  supplierId: randomUUID(),
  supplierName: name,
});
export type SeedSupplier = ReturnType<typeof supplier>;

export function seedOffer(
  who: SeedSupplier,
  partial: Partial<SeedOffer> = {},
): SeedOffer {
  return {
    publicationId: randomUUID(),
    ...who,
    sourceName: 'Tienda',
    title: 'Resina Ejemplo Flow A2 4 g',
    code: null,
    brand: null,
    level: 'EXACT',
    price: '10000',
    currency: 'CLP',
    taxStatus: 'INCLUDED',
    pack: { packType: 'caja', unitsPerPack: null, unitType: null },
    stock: { state: 'UNKNOWN', availability: null },
    shipping: null,
    verifiedAt: new Date().toISOString(),
    stale: false,
    ...partial,
  };
}

export interface SeedItem {
  description?: string;
  quantity?: string | null;
  unit?: string | null;
  /** DONE with results; omit offers for NO_RESULTS. */
  offers?: SeedOffer[];
  alternatives?: SeedOffer[];
  /** PENDING / FAILED items have no (usable) search. */
  searchStatus?: 'DONE' | 'PENDING' | 'FAILED';
  variants?: SeedOffer[][];
}

const searchOf = (item: SeedItem, variantIds: string[]) => {
  const groups = item.variants ?? (item.offers ? [item.offers] : []);
  const alternatives = item.alternatives ?? [];
  const total = groups.length + alternatives.length;
  return {
    outcome: total > 0 ? 'RESULTS' : 'NO_RESULTS',
    total,
    query: { text: item.description ?? 'ítem', by: 'DESCRIPTION' },
    searchedAt: new Date().toISOString(),
    view: {
      page: 1,
      pageSize: 20,
      total,
      totalPages: 1,
      results: groups.map((offers, index) => ({
        kind: 'VARIANT',
        id: variantIds[index],
        name: `Variante ${index + 1}`,
        offers,
      })),
      alternatives: {
        warningKey: 'x',
        items: alternatives.length
          ? [{ kind: 'ALTERNATIVE', id: randomUUID(), offers: alternatives }]
          : [],
      },
      coverage: 'complete',
      partialSources: [],
    },
  };
};

export interface SeededVersion {
  listId: string;
  versionId: string;
  number: number;
  itemIds: string[];
  /** Catalog variant ids of each item's stored search, in order. */
  variantIds: string[][];
}

/** A confirmed version whose search already ran, written straight to the DB. */
export async function seedVersion(
  t: TestApp,
  owner: Actor,
  items: SeedItem[],
  options: {
    versionSearchStatus?: 'DONE' | 'PARTIAL' | 'FAILED' | 'PENDING' | 'RUNNING';
    name?: string;
    number?: number;
    listId?: string;
  } = {},
): Promise<SeededVersion> {
  const number = options.number ?? 1;
  const list = options.listId
    ? { id: options.listId }
    : await t.prisma.productList.create({
        data: {
          ownerId: owner.userId,
          name: options.name ?? 'Lista de prueba',
          status: 'CONFIRMED',
          format: 'TEXT',
          sizeBytes: 10,
          storageKey: `lists/${owner.userId}/${randomUUID()}/original`,
        },
      });
  const version = await t.prisma.productListVersion.create({
    data: {
      listId: list.id,
      number,
      itemCount: items.length,
      confirmedAt: new Date(),
      searchedAt: new Date(),
      searchStatus: options.versionSearchStatus ?? 'DONE',
    },
  });
  const itemIds: string[] = [];
  const variantIds: string[][] = [];
  let position = 1;
  for (const item of items) {
    const status = item.searchStatus ?? 'DONE';
    const ids = (item.variants ?? (item.offers ? [item.offers] : [])).map(() =>
      randomUUID(),
    );
    variantIds.push(ids);
    const row = await t.prisma.productListVersionItem.create({
      data: {
        versionId: version.id,
        position: position++,
        source: 'MANUAL',
        description: item.description ?? `Ítem ${position - 1}`,
        quantity: item.quantity === null ? null : (item.quantity ?? '2'),
        unit: item.unit === undefined ? 'cajas' : item.unit,
        searchStatus: status,
        ...(status === 'DONE'
          ? { search: searchOf(item, ids) as never, searchedAt: new Date() }
          : {}),
      },
    });
    itemIds.push(row.id);
  }
  return {
    listId: list.id,
    versionId: version.id,
    number,
    itemIds,
    variantIds,
  };
}

export const compare = (owner: Actor, v: { listId: string; number: number }) =>
  owner.req('post', `/lists/${v.listId}/versions/${v.number}/comparisons`);

export const path = (v: { listId: string }, ...rest: string[]) =>
  [`/lists/${v.listId}`, ...rest].join('/');
