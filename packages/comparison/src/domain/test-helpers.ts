import { evaluateItem, type RawItem } from './evaluate.js';
import type { ItemEvaluation, OfferFacts, RequestedUnit } from './types.js';

export const NOW = new Date('2026-11-29T12:00:00Z');
export const FRESH = '2026-11-29T08:00:00Z';

export function offer(
  partial: Partial<OfferFacts> & { publicationId: string },
): OfferFacts {
  return {
    supplierId: partial.supplierId ?? `sup-${partial.supplierName ?? 'A'}`,
    supplierName: 'Proveedor A',
    sourceName: 'Tienda',
    title: 'Resina Ejemplo Flow A2 4 g',
    code: null,
    brand: null,
    variantId: null,
    level: 'EXACT',
    price: '10000',
    currency: 'CLP',
    taxStatus: 'INCLUDED',
    pack: { packType: 'caja', unitsPerPack: null, unitType: null },
    stock: { state: 'UNKNOWN', availability: null },
    shipping: null,
    verifiedAt: FRESH,
    stale: false,
    ...partial,
  };
}

export const cajas: RequestedUnit = { canonical: 'caja', kind: 'PACKAGING' };
export const unidades: RequestedUnit = {
  canonical: 'unidad',
  kind: 'PACKAGING',
};

export function raw(
  itemId: string,
  offers: OfferFacts[],
  extra: Partial<RawItem> = {},
): RawItem {
  return {
    itemId,
    position: Number(itemId.replace(/\D/g, '')) || 1,
    description: `Ítem ${itemId}`,
    quantity: '2',
    unit: 'cajas',
    requestedUnit: cajas,
    searchState: 'SEARCHED',
    variants: [],
    offers,
    ...extra,
  };
}

export const evaluated = (
  item: RawItem,
  approvals: {
    approvalId: string;
    itemId: string;
    publicationId: string;
  }[] = [],
): ItemEvaluation => evaluateItem(item, approvals, NOW);
