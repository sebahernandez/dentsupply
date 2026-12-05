import type {
  CatalogItem,
  PublicationClassification,
  PublicationState,
  TaxStatus,
} from '@/lib/api/types';

export const PUBLICATION_STATE_LABELS: Record<PublicationState, string> = {
  CURRENT: 'Vigente',
  NOT_CURRENT: 'No vigente',
  IN_REVIEW: 'En revisión',
};

export const CLASSIFICATION_LABELS: Record<PublicationClassification, string> =
  {
    LINKED: 'Vinculada a una variante',
    UNCLASSIFIED: 'sin clasificar',
    IN_REVIEW: 'en revisión',
  };

const TAX_LABELS: Record<TaxStatus, string> = {
  INCLUDED: 'IVA incluido',
  EXCLUDED: 'más IVA',
  UNKNOWN: 'IVA no informado',
};

export const PRICE_UNKNOWN = 'Precio por consultar';
export const STOCK_UNKNOWN = 'Stock desconocido';

/**
 * The price exactly as the source declares it, with its currency and tax
 * status. A missing price is never replaced by a number (HU-053).
 */
export function describePrice(
  item: Pick<CatalogItem, 'price' | 'currency' | 'taxStatus'>,
): string {
  if (item.price === null) return PRICE_UNKNOWN;
  const amount = Number(item.price);
  let text = item.price;
  if (item.currency && Number.isFinite(amount)) {
    try {
      text = new Intl.NumberFormat('es-CL', {
        style: 'currency',
        currency: item.currency,
      }).format(amount);
    } catch {
      text = `${item.price} ${item.currency}`;
    }
  } else if (item.currency) {
    text = `${item.price} ${item.currency}`;
  }
  return `${text} · ${TAX_LABELS[item.taxStatus]}`;
}

const STOCK_LABELS: Record<string, string> = {
  IN_STOCK: 'Con stock',
  OUT_OF_STOCK: 'Sin stock',
  BACKORDER: 'Bajo pedido',
};

/** Stock state with the exact quantity (the supplier's own data). */
export function describeStock(stock: CatalogItem['stock']): string {
  if (stock.state === 'UNKNOWN') return STOCK_UNKNOWN;
  const label = STOCK_LABELS[stock.state] ?? STOCK_UNKNOWN;
  if (stock.quantity === null) return label;
  const quantity = Number(stock.quantity);
  return `${label} · ${Number.isFinite(quantity) ? quantity : stock.quantity} u.`;
}
