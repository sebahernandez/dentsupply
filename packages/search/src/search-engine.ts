import type { Prisma, PrismaClient } from '@dentsupply/db';
import {
  ALTERNATIVE_WARNING_KEY,
  AlternativesService,
  type AlternativeEntry,
  type LatestRun,
  deriveStockPresentation,
  effectiveNormalization,
  hasIncompleteCoverage,
  isStale,
  pricePerUnit,
} from '@dentsupply/catalog';
import type { Candidate } from './domain/candidate.js';
import {
  contactMessage,
  productPageLink,
  toContactLink,
} from './domain/contact.js';
import {
  dataOriginOf,
  packKeyOf,
  pickOneOfferPerSupplier,
} from './domain/offer-selection.js';
import {
  normalizeQuery,
  type NormalizedQuery,
  type SearchFilters,
} from './domain/query.js';
import {
  applyFilters,
  attributeDisplayValue,
  buildFacets,
  paginate,
  rankCandidates,
} from './domain/ranking.js';
import { CatalogSearchRepository } from './search-repository.js';
import type {
  AlternativeResultView,
  EvidenceView,
  OfferLevel,
  OfferView,
  ResultView,
  SearchPageView,
} from './search-types.js';

/** Alternatives shown next to a page of results. */
const MAX_ALTERNATIVES = 10;

const PUBLICATION_INCLUDE = {
  offer: true,
  supplier: { select: { id: true, name: true } },
  brand: { select: { name: true } },
  overrideBrand: { select: { name: true } },
  source: {
    select: { id: true, name: true, kind: true, isPrivateIntegration: true },
  },
  matchLinks: {
    where: { validTo: null },
    select: { variantId: true, level: true, evidence: true },
  },
} satisfies Prisma.PublicationInclude;

type LoadedPublication = Prisma.PublicationGetPayload<{
  include: typeof PUBLICATION_INCLUDE;
}>;

interface AttributeDef {
  key: string;
  label: string;
}

function attributeDefs(raw: unknown): AttributeDef[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((def): AttributeDef[] => {
    const { key, label } = (def ?? {}) as { key?: unknown; label?: unknown };
    return typeof key === 'string'
      ? [{ key, label: typeof label === 'string' ? label : key }]
      : [];
  });
}

function evidenceOf(raw: unknown): EvidenceView | null {
  if (!raw || typeof raw !== 'object') return null;
  const { rule, matchedFields } = raw as {
    rule?: unknown;
    matchedFields?: unknown;
  };
  if (typeof rule !== 'string') return null;
  const fields = Array.isArray(matchedFields)
    ? matchedFields.flatMap((field) => {
        const f = (field ?? {}) as Record<string, unknown>;
        return typeof f.field === 'string' &&
          typeof f.publicationValue === 'string' &&
          typeof f.variantValue === 'string'
          ? [
              {
                field: f.field,
                publicationValue: f.publicationValue,
                variantValue: f.variantValue,
              },
            ]
          : [];
      })
    : [];
  return { rule, matchedFields: fields };
}

function unconfirmedKeys(raw: unknown): string[] {
  const list = (raw as { unconfirmed?: unknown } | null)?.unconfirmed;
  return Array.isArray(list)
    ? list.filter((key): key is string => typeof key === 'string')
    : [];
}

/**
 * Runs a search against the catalog (HU-003, HU-004, HU-006). It has no side
 * effects: quota, history and pending queries are layered on top by
 * SearchService.
 */
/** Minimal time source (structurally the API's Clock port). */
export interface SearchClock {
  now(): Date;
}

export class CatalogSearchEngine {
  private readonly alternativesService: AlternativesService;

  constructor(
    private readonly repository: CatalogSearchRepository,
    private readonly prisma: PrismaClient,
    private readonly clock: SearchClock,
  ) {
    this.alternativesService = new AlternativesService(prisma);
  }

  async run(
    text: string,
    filters: SearchFilters | undefined,
    page: number,
  ): Promise<SearchPageView> {
    const query = normalizeQuery(text, filters);
    const all = await this.repository.findCandidates(query);
    return this.present(query, all, page);
  }

  private async present(
    query: NormalizedQuery,
    all: Candidate[],
    page: number,
  ): Promise<SearchPageView> {
    const categoryLabels = await this.categoryLabels();
    const facets = buildFacets(all, categoryLabels);
    const filtered = applyFilters(all, query.filters);
    const slice = paginate(rankCandidates(filtered), page);

    const pageVariantIds = slice.items
      .filter((c) => c.kind === 'VARIANT')
      .map((c) => c.groupId);
    const pageLooseIds = slice.items
      .filter((c) => c.kind === 'UNCLASSIFIED')
      .map((c) => c.groupId);
    const matchedVariantIds = new Set(
      all.filter((c) => c.kind === 'VARIANT').map((c) => c.groupId),
    );

    const [variants, variantPubs, loosePubs, alternatives] = await Promise.all([
      this.prisma.canonicalVariant.findMany({
        where: { id: { in: pageVariantIds } },
        include: { product: { include: { brand: true, category: true } } },
      }),
      this.prisma.publication.findMany({
        where: {
          status: 'ACTIVE',
          matchLinks: {
            some: {
              validTo: null,
              variantId: { in: pageVariantIds },
              level: { not: null },
            },
          },
        },
        include: PUBLICATION_INCLUDE,
        orderBy: { id: 'asc' },
      }),
      this.prisma.publication.findMany({
        where: { id: { in: pageLooseIds }, status: 'ACTIVE' },
        include: PUBLICATION_INCLUDE,
      }),
      this.alternativesFor(pageVariantIds, matchedVariantIds),
    ]);

    const altPubIds = alternatives.flatMap((a) =>
      a.entry.publications.map((p) => p.publicationId),
    );
    const altPubs = altPubIds.length
      ? await this.prisma.publication.findMany({
          where: { id: { in: altPubIds }, status: 'ACTIVE' },
          include: PUBLICATION_INCLUDE,
          orderBy: { id: 'asc' },
        })
      : [];

    const shown = [...variantPubs, ...loosePubs, ...altPubs];
    const involvedSourceIds = [
      ...new Set([
        ...shown.map((p) => p.sourceId),
        ...filtered.flatMap((c) => c.sourceIds),
      ]),
    ];
    const runs = await this.latestRuns(involvedSourceIds);
    const channels = await this.channelsBySupplier(shown);
    // One instant for the whole page, so every offer is judged the same way.
    const now = this.clock.now();

    const offerOf = (
      pub: LoadedPublication,
      level: OfferLevel | null,
      extra: {
        evidence: EvidenceView | null;
        differences: { key: string; label: string }[];
      },
    ): OfferView =>
      this.offerView(pub, level, extra, runs.get(pub.sourceId), channels, now);

    const factsOf = (
      pub: LoadedPublication,
      view: OfferView,
      exact: boolean,
    ) => ({
      supplierId: pub.supplierId,
      sourceId: pub.sourceId,
      packKey: packKeyOf(view.pack),
      verifiedAt: view.verifiedAt === null ? null : new Date(view.verifiedAt),
      stockConfirmed: view.stock.state === 'CONFIRMED',
      exact,
      publicationId: pub.id,
    });

    const variantById = new Map(variants.map((v) => [v.id, v]));
    const results: ResultView[] = [];
    for (const candidate of slice.items) {
      if (candidate.kind === 'VARIANT') {
        const variant = variantById.get(candidate.groupId);
        if (!variant) continue;
        const defs = attributeDefs(variant.product.category.attributes);
        const labelOf = (key: string) =>
          defs.find((d) => d.key === key)?.label ?? key;
        const linked = variantPubs.flatMap((pub) => {
          const link = pub.matchLinks.find(
            (l) => l.variantId === variant.id && l.level !== null,
          );
          return link
            ? [
                {
                  pub,
                  link,
                  view: offerOf(pub, link.level as OfferLevel, {
                    evidence: evidenceOf(link.evidence),
                    differences:
                      link.level === 'POSSIBLE'
                        ? unconfirmedKeys(link.evidence).map((key) => ({
                            key,
                            label: labelOf(key),
                          }))
                        : [],
                  }),
                },
              ]
            : [];
        });
        // HU-042: one offer per supplier and pack when several sources of
        // the supplier brought it. Totals and pages count variants, so this never changes
        // them.
        const offers = pickOneOfferPerSupplier(linked, ({ pub, link, view }) =>
          factsOf(pub, view, link.level === 'EXACT'),
        )
          .sort(
            (a, b) =>
              Number(b.link.level === 'EXACT') -
                Number(a.link.level === 'EXACT') ||
              (a.pub.title ?? '').localeCompare(b.pub.title ?? '') ||
              a.pub.id.localeCompare(b.pub.id),
          )
          .map(({ view }) => view);
        results.push({
          kind: 'VARIANT',
          id: variant.id,
          name: variant.product.name,
          brand: {
            slug: variant.product.brand.slug,
            name: variant.product.brand.name,
          },
          line: variant.product.productLine,
          category: {
            key: variant.product.category.key,
            name: variant.product.category.name,
          },
          attributes: this.attributeViews(variant.attributes, defs),
          offers,
        });
      } else {
        const pub = loosePubs.find((p) => p.id === candidate.groupId);
        if (!pub) continue;
        results.push({
          kind: 'UNCLASSIFIED',
          id: pub.id,
          label: 'sin clasificar',
          title: pub.title,
          brand: candidate.brandSlug
            ? {
                slug: candidate.brandSlug,
                name: candidate.brandName ?? candidate.brandSlug,
              }
            : null,
          offers: [offerOf(pub, null, { evidence: null, differences: [] })],
        });
      }
    }

    const pubById = new Map(altPubs.map((p) => [p.id, p]));
    const alternativeViews: AlternativeResultView[] = alternatives.map(
      ({ entry, alternativeTo, defs }) => ({
        kind: 'ALTERNATIVE',
        level: 'ALTERNATIVE',
        preselectable: false,
        warningKey: ALTERNATIVE_WARNING_KEY,
        id: entry.variant.id,
        name: entry.product.name,
        brand: entry.product.brand,
        line: entry.product.line,
        category: entry.category,
        attributes: this.attributeViews(entry.variant.attributes, defs),
        alternativeTo,
        offers: pickOneOfferPerSupplier(
          entry.publications.flatMap(({ publicationId }) => {
            const pub = pubById.get(publicationId);
            return pub
              ? [
                  {
                    pub,
                    view: offerOf(pub, 'ALTERNATIVE', {
                      evidence: {
                        rule: 'SAME_CATEGORY',
                        matchedFields: [
                          {
                            field: 'category',
                            publicationValue: entry.category.name,
                            variantValue: entry.category.name,
                          },
                        ],
                      },
                      differences: [],
                    }),
                  },
                ]
              : [];
          }),
          ({ pub, view }) => factsOf(pub, view, false),
        ).map(({ view }) => view),
      }),
    );

    const failing = filtered
      .flatMap((c) => c.sourceIds)
      .filter((id, index, ids) => ids.indexOf(id) === index)
      .filter((id) => hasIncompleteCoverage(runs.get(id)));
    const partialSources = failing.length
      ? (
          await this.prisma.source.findMany({
            where: { id: { in: failing } },
            select: { name: true, supplier: { select: { name: true } } },
            orderBy: { id: 'asc' },
          })
        ).map((s) => ({ name: s.name, supplierName: s.supplier.name }))
      : [];

    return {
      page: slice.page,
      pageSize: slice.pageSize,
      total: slice.total,
      totalPages: slice.totalPages,
      results,
      alternatives: {
        warningKey: ALTERNATIVE_WARNING_KEY,
        items: alternativeViews,
      },
      facets,
      coverage: partialSources.length > 0 ? 'partial' : 'complete',
      partialSources,
    };
  }

  private attributeViews(
    attributes: unknown,
    defs: AttributeDef[],
  ): { key: string; label: string; value: string }[] {
    return Object.entries((attributes ?? {}) as Record<string, unknown>)
      .flatMap(([key, raw]) => {
        const value = attributeDisplayValue(raw);
        return value === null
          ? []
          : [
              {
                key,
                label: defs.find((d) => d.key === key)?.label ?? key,
                value,
              },
            ];
      })
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  /** Attribute labels across the active categories (for the facets). */
  private async categoryLabels(): Promise<Map<string, string>> {
    const categories = await this.prisma.canonicalCategory.findMany({
      where: { active: true },
      select: { attributes: true },
      orderBy: { key: 'asc' },
    });
    const labels = new Map<string, string>();
    for (const category of categories) {
      for (const def of attributeDefs(category.attributes)) {
        if (!labels.has(def.key)) labels.set(def.key, def.label);
      }
    }
    return labels;
  }

  /**
   * ALTERNATIVE results (HU-004, HU-027): other products of the same staff
   * category, derived by AlternativesService from the variants on this page.
   * Variants that already match the query are never repeated here.
   */
  private async alternativesFor(
    pageVariantIds: string[],
    matchedVariantIds: Set<string>,
  ) {
    const found = new Map<
      string,
      {
        entry: AlternativeEntry & { category: { key: string; name: string } };
        alternativeTo: string[];
        defs: AttributeDef[];
      }
    >();
    for (const variantId of pageVariantIds) {
      const result = await this.alternativesService.alternativesFor(variantId);
      if (!result) continue;
      for (const alternative of result.alternatives) {
        if (matchedVariantIds.has(alternative.variant.id)) continue;
        if (alternative.publications.length === 0) continue;
        const existing = found.get(alternative.variant.id);
        if (existing) {
          existing.alternativeTo.push(variantId);
        } else {
          found.set(alternative.variant.id, {
            entry: { ...alternative, category: result.category },
            alternativeTo: [variantId],
            defs: [],
          });
        }
      }
    }
    const picked = [...found.values()]
      .sort((a, b) =>
        a.entry.variant.key < b.entry.variant.key
          ? -1
          : a.entry.variant.key > b.entry.variant.key
            ? 1
            : 0,
      )
      .slice(0, MAX_ALTERNATIVES);
    if (picked.length === 0) return [];
    const categories = await this.prisma.canonicalCategory.findMany({
      where: {
        key: { in: [...new Set(picked.map((p) => p.entry.category.key))] },
      },
      select: { key: true, attributes: true },
    });
    const defsByCategory = new Map(
      categories.map((c) => [c.key, attributeDefs(c.attributes)]),
    );
    for (const item of picked) {
      item.defs = defsByCategory.get(item.entry.category.key) ?? [];
    }
    return picked;
  }

  /** Latest FINISHED sync run of each source (a RUNNING one proves nothing). */
  private async latestRuns(
    sourceIds: string[],
  ): Promise<Map<string, LatestRun>> {
    if (sourceIds.length === 0) return new Map();
    const runs = await this.prisma.syncRun.findMany({
      // A webhook refresh of one product says nothing about the whole source.
      where: {
        sourceId: { in: sourceIds },
        status: { not: 'RUNNING' },
        scope: 'FULL',
      },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      distinct: ['sourceId'],
      select: { sourceId: true, status: true, startedAt: true },
    });
    return new Map(
      runs.map((run) => [
        run.sourceId,
        {
          status: run.status as LatestRun['status'],
          startedAt: run.startedAt,
        },
      ]),
    );
  }

  /** Stored channels of the suppliers on the page (re-validated on read). */
  private async channelsBySupplier(
    publications: LoadedPublication[],
  ): Promise<Map<string, { kind: string; value: string }[]>> {
    const supplierIds = [...new Set(publications.map((p) => p.supplierId))];
    const rows = supplierIds.length
      ? await this.prisma.supplierContactChannel.findMany({
          where: { supplierId: { in: supplierIds } },
          orderBy: [{ kind: 'asc' }, { value: 'asc' }],
        })
      : [];
    const bySupplier = new Map<string, { kind: string; value: string }[]>();
    for (const row of rows) {
      const list = bySupplier.get(row.supplierId) ?? [];
      list.push({ kind: row.kind, value: row.value });
      bySupplier.set(row.supplierId, list);
    }
    return bySupplier;
  }

  private offerView(
    pub: LoadedPublication,
    level: OfferLevel | null,
    extra: {
      evidence: EvidenceView | null;
      differences: { key: string; label: string }[];
    },
    latestRun: LatestRun | undefined,
    channels: Map<string, { kind: string; value: string }[]>,
    now: Date,
  ): OfferView {
    const offer = pub.offer;
    const effective = effectiveNormalization(
      {
        brandId: pub.brandId,
        packType: pub.packType,
        unitsPerPack: pub.unitsPerPack,
        unitType: pub.unitType,
        contentPerUnit: pub.contentPerUnit?.toFixed() ?? null,
        contentUnit: pub.contentUnit,
      },
      {
        brandId: pub.overrideBrandId,
        packType: pub.overridePackType,
        unitsPerPack: pub.overrideUnitsPerPack,
        unitType: pub.overrideUnitType,
        contentPerUnit: pub.overrideContentPerUnit?.toFixed() ?? null,
        contentUnit: pub.overrideContentUnit,
      },
    );
    const price = offer?.price?.toFixed() ?? null;
    const code = pub.sku ?? pub.manufacturerCode ?? pub.gtin ?? null;
    const message = contactMessage(pub.title ?? 'producto', code);
    const links = [
      ...(channels.get(pub.supplierId) ?? []).flatMap((channel) => {
        const link = toContactLink(
          channel.kind as Parameters<typeof toContactLink>[0],
          channel.value,
          message,
        );
        return link ? [link] : [];
      }),
      ...(() => {
        const page = productPageLink(pub.url);
        return page ? [page] : [];
      })(),
    ];
    const seen = new Set<string>();
    const unique = links.filter((link) => {
      if (seen.has(link.href)) return false;
      seen.add(link.href);
      return true;
    });
    return {
      publicationId: pub.id,
      title: pub.title,
      supplierId: pub.supplierId,
      supplierName: pub.supplier.name,
      sourceName: pub.source.name,
      code,
      brand: pub.overrideBrand?.name ?? pub.brand?.name ?? null,
      dataOrigin: dataOriginOf(pub.source.kind),
      level,
      preselectable: level === 'EXACT',
      evidence: extra.evidence,
      differences: extra.differences,
      price,
      currency: offer?.currency ?? null,
      taxStatus: offer?.taxStatus ?? 'UNKNOWN',
      pricePerUnit: pricePerUnit(price, effective.unitsPerPack),
      pack: {
        packType: effective.packType,
        unitsPerPack: effective.unitsPerPack,
        unitType: effective.unitType,
        contentPerUnit:
          effective.contentPerUnit !== null && effective.contentUnit !== null
            ? { amount: effective.contentPerUnit, unit: effective.contentUnit }
            : null,
      },
      // Only the derived presentation: neither the declared text nor the exact
      // quantity ever leave the server (HU-035).
      stock: deriveStockPresentation({
        stockState: offer?.stockState ?? 'UNKNOWN',
        stockQuantity: offer?.stockQuantity?.toFixed() ?? null,
        inventoryTracked: offer?.inventoryTracked ?? false,
        isPrivateIntegration: pub.source.isPrivateIntegration,
        verifiedAt: offer?.verifiedAt ?? null,
        latestRun,
        now,
      }),
      shipping: offer?.shipping ?? null,
      verifiedAt: offer?.verifiedAt.toISOString() ?? null,
      stale: isStale(offer?.verifiedAt ?? null, latestRun, now),
      contact: { message, channels: unique },
    };
  }
}
