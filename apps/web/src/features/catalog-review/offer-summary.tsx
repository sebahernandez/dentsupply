import type { OfferView } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import {
  describePrice,
  describeShipping,
  describeStock,
  describeTax,
} from './labels';

/**
 * The offer exactly as the source declared it. Unknown values keep their
 * explicit wording: nothing is assumed, converted or added up.
 */
export function OfferSummary({ offer }: { offer: OfferView | null }) {
  if (!offer) {
    return (
      <p className="text-sm text-muted-foreground">
        Esta publicación no tiene una oferta registrada.
      </p>
    );
  }
  return (
    <dl
      className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2"
      data-testid="offer"
    >
      <Item label="Precio por envase" value={describePrice(offer)} />
      <Item label="Impuestos" value={describeTax(offer)} />
      <Item label="Stock" value={describeStock(offer)} />
      <Item label="Despacho" value={describeShipping(offer)} />
      <Item label="Verificada" value={formatDateTime(offer.verifiedAt)} />
      <Item label="Vigente desde" value={formatDateTime(offer.validFrom)} />
    </dl>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}
