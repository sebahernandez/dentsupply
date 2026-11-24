import type {
  BaseUnit,
  LinkOrigin,
  MatchLevel,
  OfferView,
  ReviewReasonCode,
} from '@/lib/api/types';

/** Spanish labels of the review reasons (queue and detail). */
export const REASON_LABELS: Record<ReviewReasonCode, string> = {
  UNKNOWN_PACK_SIZE: 'Envase desconocido',
  AMBIGUOUS_PRESENTATION: 'Presentación ambigua',
  AMBIGUOUS_PRICE: 'Precio ambiguo',
  IDENTIFIER_CONFLICT: 'Identificador en conflicto',
  TIE: 'Empate entre candidatas',
  USER_REPORTED: 'Reportada por un usuario',
};

/** What each reason means for the reviewer, shown next to the badge. */
export const REASON_HELP: Record<ReviewReasonCode, string> = {
  UNKNOWN_PACK_SIZE:
    'La fuente no declara cuántas unidades trae el envase. Indica el valor correcto.',
  AMBIGUOUS_PRESENTATION:
    'El título admite más de una lectura de la presentación. Corrígela o márcala como resuelta.',
  AMBIGUOUS_PRICE:
    'El precio no se pudo leer sin suponer un formato. Se muestra como «Precio por consultar» hasta que lo marques como resuelto.',
  IDENTIFIER_CONFLICT:
    'Un identificador (GTIN o código) apunta a una variante que otros datos contradicen. Decide la asociación.',
  TIE: 'Más de una variante cumple la misma regla. Elige la correcta o márcala sin clasificar.',
  USER_REPORTED:
    'Un profesional indicó que la coincidencia parece incorrecta. Revisa su comentario.',
};

export function reasonLabel(code: string): string {
  return code in REASON_LABELS ? REASON_LABELS[code as ReviewReasonCode] : code;
}

export const LEVEL_LABELS: Record<MatchLevel, string> = {
  EXACT: 'Exacta',
  POSSIBLE: 'Posible',
};

export const ORIGIN_LABELS: Record<LinkOrigin, string> = {
  AUTO: 'Automática',
  MANUAL: 'Manual',
};

export const UNIT_LABELS: Record<BaseUnit, string> = {
  G: 'g',
  ML: 'ml',
  MM: 'mm',
  UNIT: 'unidad',
};

/** Rules the matcher can cite as evidence (HU-027). */
export const RULE_LABELS: Record<string, string> = {
  IDENTIFIER_GTIN: 'Identificador fuerte: GTIN',
  IDENTIFIER_MANUFACTURER_CODE:
    'Identificador fuerte: código de fabricante con marca',
  ATTRIBUTES_COMPLETE: 'Marca, línea y todos los atributos coinciden',
  ATTRIBUTES_PARTIAL:
    'Misma marca y línea, con atributos sin declarar por la fuente',
  MANUAL: 'Decisión manual de un revisor',
  SAME_CATEGORY:
    'Misma categoría funcional asignada por el equipo de DentSupply',
};

export const FIELD_LABELS: Record<string, string> = {
  gtin: 'GTIN',
  manufacturerCode: 'Código de fabricante',
  brand: 'Marca',
  productLine: 'Línea de producto',
  contentPerUnit: 'Contenido por unidad',
  shade: 'Tono',
  concentration: 'Concentración',
};

export function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

export const BRAND_MATCH_LABELS: Record<string, string> = {
  NORMALIZED: 'Marca reconocida',
  UNNORMALIZED: 'Marca sin normalizar',
};

export const OUTCOME_LABELS: Record<string, string> = {
  LINKED: 'Asociada',
  UNCLASSIFIED: 'Sin clasificar',
  REVIEW: 'En revisión',
};

export const STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Activa',
  MISSING_AT_SOURCE: 'Ausente en la fuente',
  NOT_CURRENT: 'No vigente',
  INVALID: 'Inválida',
};

// --- Offer (HU-028): values as declared, never assumed ---------------------

export const PRICE_UNKNOWN = 'Precio por consultar';
export const STOCK_UNKNOWN = 'Stock desconocido';
export const SHIPPING_UNKNOWN = 'Despacho por confirmar con el proveedor';

const TAX_LABELS: Record<OfferView['taxStatus'], string> = {
  INCLUDED: 'IVA incluido',
  EXCLUDED: 'IVA no incluido',
  UNKNOWN: 'IVA desconocido',
};

/** What these helpers read: the review and the search offers both have it. */
type DeclaredOffer = Pick<
  OfferView,
  'taxStatus' | 'stockReported' | 'stockState' | 'shipping'
> & { price: string | null; currency: string | null };

/** The price per pack as declared, in its own currency, never converted. */
export function describePrice(
  offer: DeclaredOffer & { currencyDeclared?: string | null },
): string {
  if (offer.price === null) return PRICE_UNKNOWN;
  const currency = offer.currency ?? offer.currencyDeclared;
  return currency ? `${offer.price} ${currency}` : offer.price;
}

export function describeTax(offer: DeclaredOffer): string {
  return TAX_LABELS[offer.taxStatus];
}

export function describeStock(offer: DeclaredOffer): string {
  if (offer.stockState === 'UNKNOWN') return STOCK_UNKNOWN;
  const state = offer.stockState === 'IN_STOCK' ? 'En stock' : 'Sin stock';
  return offer.stockReported ? `${state} (${offer.stockReported})` : state;
}

export function describeShipping(offer: DeclaredOffer): string {
  return offer.shipping ?? SHIPPING_UNKNOWN;
}
