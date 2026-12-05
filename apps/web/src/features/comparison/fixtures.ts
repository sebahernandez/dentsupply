import type {
  ComparisonHistoryEntry,
  ComparisonItem,
  ComparisonOffer,
  ComparisonPlan,
  ComparisonRun,
  ComparisonSelection,
  DraftChannelLink,
  DraftChannels,
  PlanLine,
  RfqDraft,
  StrategyOutcome,
} from '@/lib/api/types';

// Fictitious API answers shared by the comparison component tests.

export function comparisonOffer(
  overrides: Partial<ComparisonOffer> = {},
): ComparisonOffer {
  return {
    publicationId: 'pub-1',
    supplierId: 'sup-a',
    supplierName: 'Proveedor A',
    sourceName: 'Archivo Ejemplo',
    title: 'Resina Ejemplo Flow A2 4 g',
    code: 'RX-12',
    brand: 'Marca Ejemplo',
    variantId: 'variant-1',
    level: 'EXACT',
    price: '10000',
    currency: 'CLP',
    taxStatus: 'INCLUDED',
    pack: { packType: 'caja', unitsPerPack: null, unitType: null },
    stock: { state: 'CONFIRMED', availability: 'AVAILABLE' },
    shipping: null,
    verifiedAt: '2026-11-29T08:00:00.000Z',
    stale: false,
    status: 'COMPUTED',
    packs: '2',
    cost: '20000',
    leftover: null,
    approved: false,
    approvalId: null,
    ...overrides,
  };
}

export function comparisonItem(
  overrides: Partial<ComparisonItem> = {},
): ComparisonItem {
  return {
    itemId: 'item-1',
    position: 1,
    description: 'Resina A2',
    quantity: '2',
    unit: 'caja',
    searchState: 'SEARCHED',
    variantCount: 1,
    variants: [{ variantId: 'variant-1', name: 'Resina A2', chosen: false }],
    variantChoice: { required: false, chosen: [], unavailable: [] },
    offers: [comparisonOffer()],
    nonParticipating: {
      count: 0,
      reason: 'NOT_APPROVED',
      notChosenVariant: 0,
      byLevel: { POSSIBLE: 0, ALTERNATIVE: 0, UNCLASSIFIED: 0 },
      availableToApprove: [],
    },
    approvalsUnavailable: [],
    ...overrides,
  };
}

export function planLine(overrides: Partial<PlanLine> = {}): PlanLine {
  return {
    itemId: 'item-1',
    position: 1,
    publicationId: 'pub-1',
    supplierId: 'sup-a',
    supplierName: 'Proveedor A',
    status: 'COMPUTED',
    packs: '2',
    cost: '20000',
    leftover: null,
    taxStatus: 'INCLUDED',
    stale: false,
    unassignedReason: null,
    ...overrides,
  };
}

export function plan(overrides: Partial<ComparisonPlan> = {}): ComparisonPlan {
  return {
    lines: [planLine()],
    suppliers: [
      {
        supplierId: 'sup-a',
        supplierName: 'Proveedor A',
        itemCount: 1,
        pricedItems: 1,
        unpricedItems: 0,
        subtotal: '20000',
        shipping: 'TO_CONFIRM_WITH_SUPPLIER',
      },
    ],
    coverage: { covered: 1, total: 1 },
    supplierCount: 1,
    knownTotal: '20000',
    costedItems: 1,
    warnings: [],
    ...overrides,
  };
}

export function outcome(
  strategy: StrategyOutcome['strategy'],
  overrides: Partial<StrategyOutcome> = {},
): StrategyOutcome {
  return {
    strategy,
    approximate: false,
    picks: { 'item-1': 'pub-1' },
    plan: plan(),
    versusMinCost: null,
    ...overrides,
  };
}

export function run(overrides: Partial<ComparisonRun> = {}): ComparisonRun {
  const summary = {
    covered: 1,
    total: 1,
    knownTotal: '20000',
    supplierCount: 1,
    approximate: false,
  };
  return {
    id: 'run-1',
    listId: 'list-1',
    versionNumber: 1,
    comparedAt: '2026-11-29T12:00:00.000Z',
    versionSearchStatus: 'DONE',
    currency: 'CLP',
    summary: { minCost: summary, minSuppliers: summary },
    warnings: [],
    approvalsUsed: [],
    variantChoicesUsed: [],
    items: [comparisonItem()],
    strategies: {
      minCost: outcome('MIN_COST'),
      minSuppliers: outcome('MIN_SUPPLIERS'),
    },
    ...overrides,
  };
}

export function historyEntry(
  overrides: Partial<ComparisonHistoryEntry> = {},
): ComparisonHistoryEntry {
  return {
    id: 'run-1',
    comparedAt: '2026-11-29T12:00:00.000Z',
    versionNumber: 1,
    summary: run().summary,
    hasSelection: false,
    draftCount: 0,
    ...overrides,
  };
}

export function selection(
  overrides: Partial<ComparisonSelection> = {},
): ComparisonSelection {
  const base = plan();
  return {
    id: 'sel-1',
    runId: 'run-1',
    startStrategy: 'MIN_COST',
    version: 1,
    updatedAt: '2026-11-29T12:30:00.000Z',
    lines: base.lines.map((line) => ({
      ...line,
      adjusted: false,
      suggestedPublicationId: line.publicationId,
    })),
    suppliers: base.suppliers,
    coverage: base.coverage,
    supplierCount: base.supplierCount,
    knownTotal: base.knownTotal,
    costedItems: base.costedItems,
    warnings: base.warnings,
    ...overrides,
  };
}

export function draft(overrides: Partial<RfqDraft> = {}): RfqDraft {
  return {
    id: 'draft-1',
    runId: 'run-1',
    supplierId: 'sup-a',
    supplierName: 'Proveedor A',
    itemIds: ['item-1'],
    subject: 'Solicitud de cotización',
    body: 'Estimados: solicitamos cotización.',
    selectionChanged: false,
    createdAt: '2026-11-29T12:40:00.000Z',
    updatedAt: '2026-11-29T12:40:00.000Z',
    opens: [],
    ...overrides,
  };
}

export function channelLink(
  overrides: Partial<DraftChannelLink> = {},
): DraftChannelLink {
  return {
    channelId: 'channel-wa',
    kind: 'WHATSAPP',
    value: '56911112222',
    href: 'https://wa.me/56911112222?text=Hola',
    hrefWithoutText: 'https://wa.me/56911112222',
    length: 40,
    tooLong: false,
    carriesText: true,
    ...overrides,
  };
}

export function channels(
  overrides: Partial<DraftChannels> = {},
): DraftChannels {
  return {
    draftId: 'draft-1',
    copyText: { subject: 'Solicitud de cotización', body: 'Hola' },
    whatsapp: [channelLink()],
    email: [],
    others: [],
    mustChoose: { WHATSAPP: false, EMAIL: false },
    ...overrides,
  };
}
