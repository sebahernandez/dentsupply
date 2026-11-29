import { response, variant } from '@/features/search/fixtures';
import type {
  ItemSearch,
  ListItemView,
  ListSummaryView,
  ListVersionView,
  VersionItemView,
} from '@/lib/api/types';

// Fictitious API answers shared by the lists component tests.

export function listSummary(
  overrides: Partial<ListSummaryView> = {},
): ListSummaryView {
  return {
    id: 'list-1',
    name: 'Pedido de noviembre',
    status: 'READY_FOR_REVIEW',
    format: 'CSV',
    originalFilename: 'pedido.csv',
    sizeBytes: 2048,
    progress: null,
    failure: null,
    notices: [],
    versionCount: 0,
    latestVersion: null,
    createdAt: '2026-11-20T15:30:00.000Z',
    updatedAt: '2026-11-21T15:30:00.000Z',
    ...overrides,
  };
}

export function listItem(overrides: Partial<ListItemView> = {}): ListItemView {
  return {
    id: 'item-1',
    position: 1,
    source: 'EXTRACTED',
    description: 'Guantes nitrilo M',
    quantity: '3',
    unit: 'caja',
    brand: null,
    code: null,
    reasons: [],
    needsReview: false,
    original: {
      description: 'Guantes nitrilo M',
      quantity: '3',
      unit: 'caja',
      brand: null,
      code: null,
      reasons: [],
    },
    evidence: {
      rawText: '3 x guantes nitrilo M',
      location: { type: 'LINE', line: 1 },
    },
    deleted: false,
    version: 1,
    ...overrides,
  };
}

export function itemSearch(overrides: Partial<ItemSearch> = {}): ItemSearch {
  return {
    outcome: 'RESULTS',
    total: 1,
    query: { text: 'Guantes nitrilo M', by: 'DESCRIPTION' },
    view: (({ quota, historyEntryId, ...view }) => {
      void quota;
      void historyEntryId;
      return view;
    })(response({ results: [variant()] })),
    searchedAt: '2026-11-22T12:00:00.000Z',
    ...overrides,
  };
}

export function versionItem(
  overrides: Partial<VersionItemView> = {},
): VersionItemView {
  return {
    ...listItem(),
    searchStatus: 'DONE',
    search: itemSearch(),
    searchedAt: '2026-11-22T12:00:00.000Z',
    ...overrides,
  };
}

export function listVersion(
  overrides: Partial<ListVersionView> = {},
): ListVersionView {
  const items = overrides.items ?? [versionItem()];
  return {
    number: 1,
    itemCount: items.length,
    confirmedAt: '2026-11-22T11:00:00.000Z',
    searchedAt: '2026-11-22T12:00:00.000Z',
    searchStatus: 'DONE',
    searchProgress: {
      total: items.length,
      done: items.filter((item) => item.searchStatus === 'DONE').length,
      failed: items.filter((item) => item.searchStatus === 'FAILED').length,
    },
    searchFailureReference: null,
    readOnly: true,
    items,
    ...overrides,
  };
}
