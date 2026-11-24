import { Badge } from '@/components/ui/badge';
import type { OfferView } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import {
  describeDeclaredStock,
  describePrice,
  describeShipping,
  describeStock,
  describeStockQuantity,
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
    <div className="grid gap-3" data-testid="offer" data-stale={offer.stale}>
      {offer.stale ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="destructive" data-testid="stale-badge">
            Desactualizado
          </Badge>
          <span className="text-muted-foreground">
            Última verificación: {formatDateTime(offer.verifiedAt)}
          </span>
        </div>
      ) : null}
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <Item label="Precio por envase" value={describePrice(offer)} />
        <Item label="Impuestos" value={describeTax(offer)} />
        <Item
          label="Disponibilidad declarada"
          value={describeDeclaredStock(offer.stockState)}
        />
        {offer.stockQuantity !== null ? (
          <Item
            label="Cantidad (solo equipo)"
            value={describeStockQuantity(offer.stockQuantity)}
          />
        ) : null}
        <Item
          label="Stock que ven los profesionales"
          value={describeStock(offer.stock, offer.verifiedAt)}
        />
        <Item label="Despacho" value={describeShipping(offer)} />
        <Item label="Verificada" value={formatDateTime(offer.verifiedAt)} />
        <Item label="Vigente desde" value={formatDateTime(offer.validFrom)} />
      </dl>
    </div>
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
