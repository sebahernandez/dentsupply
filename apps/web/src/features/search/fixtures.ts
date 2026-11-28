import type {
  AlternativeResult,
  SearchOffer,
  SearchResponse,
  UnclassifiedResult,
  VariantResult,
} from '@/lib/api/types';

// Fictitious API answers shared by the component tests.

export function offer(overrides: Partial<SearchOffer> = {}): SearchOffer {
  return {
    publicationId: 'pub-1',
    title: 'Resina Ejemplo A2 jeringa 4 g',
    supplierName: 'Proveedor Ejemplo',
    sourceName: 'Archivo Ejemplo',
    dataOrigin: 'SUPPLIER_STORE',
    level: 'EXACT',
    preselectable: true,
    evidence: {
      rule: 'ATTRIBUTES_COMPLETE',
      matchedFields: [
        {
          field: 'attribute:shade',
          publicationValue: 'A2',
          variantValue: 'A2',
        },
      ],
    },
    differences: [],
    price: '8500',
    currency: 'CLP',
    taxStatus: 'INCLUDED',
    pricePerUnit: null,
    pack: {
      packType: null,
      unitsPerPack: null,
      unitType: null,
      contentPerUnit: null,
    },
    stock: { state: 'CONFIRMED', availability: 'AVAILABLE' },
    shipping: null,
    verifiedAt: '2026-11-20T15:30:00.000Z',
    stale: false,
    contact: {
      message:
        'Hola, me interesa el producto Resina Ejemplo (código SKU-1). ¿Me pueden dar más información?',
      channels: [
        { kind: 'WHATSAPP', href: 'https://wa.me/56911112222?text=Hola' },
        { kind: 'EMAIL', href: 'mailto:ventas@proveedor.example.test' },
        { kind: 'PHONE', href: 'tel:+56223456789' },
        { kind: 'PRODUCT_PAGE', href: 'https://tienda.example.test/p/1' },
      ],
    },
    ...overrides,
  };
}

export function variant(
  offers: SearchOffer[] = [offer()],
  overrides: Partial<VariantResult> = {},
): VariantResult {
  return {
    kind: 'VARIANT',
    id: 'variant-1',
    name: 'Resina Ejemplo Flow',
    brand: { slug: 'marca-a', name: 'Marca A' },
    line: 'Ejemplo Flow',
    category: { key: 'resina', name: 'Resina compuesta' },
    attributes: [{ key: 'shade', label: 'Tono', value: 'A2' }],
    offers,
    ...overrides,
  };
}

export function unclassified(
  overrides: Partial<UnclassifiedResult> = {},
): UnclassifiedResult {
  return {
    kind: 'UNCLASSIFIED',
    id: 'pub-9',
    label: 'sin clasificar',
    title: 'Cemento genérico',
    brand: null,
    offers: [offer({ publicationId: 'pub-9', level: null, evidence: null })],
    ...overrides,
  };
}

export function alternative(
  overrides: Partial<AlternativeResult> = {},
): AlternativeResult {
  return {
    kind: 'ALTERNATIVE',
    level: 'ALTERNATIVE',
    preselectable: false,
    warningKey: 'catalog.alternative.not_clinically_equivalent',
    id: 'variant-2',
    name: 'Resina Otra Línea',
    brand: { slug: 'marca-b', name: 'Marca B' },
    line: 'Otra Línea',
    category: { key: 'resina', name: 'Resina compuesta' },
    attributes: [],
    alternativeTo: ['variant-1'],
    offers: [
      offer({
        publicationId: 'pub-2',
        level: 'ALTERNATIVE',
        preselectable: false,
        evidence: {
          rule: 'SAME_CATEGORY',
          matchedFields: [
            {
              field: 'category',
              publicationValue: 'Resina compuesta',
              variantValue: 'Resina compuesta',
            },
          ],
        },
      }),
    ],
    ...overrides,
  };
}

export function response(
  overrides: Partial<SearchResponse> = {},
): SearchResponse {
  return {
    page: 1,
    pageSize: 20,
    total: 1,
    totalPages: 1,
    results: [variant()],
    alternatives: {
      warningKey: 'catalog.alternative.not_clinically_equivalent',
      items: [],
    },
    facets: { brands: [], attributes: [] },
    coverage: 'complete',
    partialSources: [],
    quota: null,
    historyEntryId: null,
    ...overrides,
  };
}
