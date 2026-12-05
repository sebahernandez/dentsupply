import { Badge } from '@/components/ui/badge';
import {
  describeShipping,
  describeStock,
} from '@/features/catalog-review/labels';
import { LEVEL_COPY, UNCLASSIFIED_COPY } from '@/features/search/labels';
import type {
  ComparisonItem,
  ComparisonOffer,
  PlanLine,
  PlanUnassignedReason,
} from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import {
  APPROVED_UNAVAILABLE,
  NO_WINNER_HELP,
  NO_WINNER_LABELS,
  OFFER_STATUS_LABELS,
  STALE_PRICE_LABEL,
  TAX_LABELS,
  describeLeftover,
  describePacks,
  formatClp,
} from './labels';

/** Level of an offer as the search shows it (unclassified has none). */
export const levelLabel = (offer: Pick<ComparisonOffer, 'level'>) =>
  offer.level ? LEVEL_COPY[offer.level].label : UNCLASSIFIED_COPY.label;

/** Why there is no offer: the reason, with what the user can do about it. */
export function NoOfferReason({
  reason,
}: {
  reason: PlanUnassignedReason | null;
}) {
  const label = NO_WINNER_LABELS[reason ?? 'LEFT_UNASSIGNED'];
  const help =
    reason && reason !== 'LEFT_UNASSIGNED' ? NO_WINNER_HELP[reason] : null;
  return (
    <div className="grid gap-0.5" data-testid="no-offer" data-reason={reason}>
      <p className="text-sm font-medium">{label}</p>
      {help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
    </div>
  );
}

/** Flags that qualify the price of an offer or of a chosen line. */
export function PriceFlags({
  status,
  taxStatus,
  stale,
}: {
  status: ComparisonOffer['status'] | null;
  taxStatus: ComparisonOffer['taxStatus'] | null;
  stale: boolean;
}) {
  const statusLabel = status ? OFFER_STATUS_LABELS[status] : null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {statusLabel ? (
        <Badge variant="outline" data-testid="status-flag">
          {statusLabel}
        </Badge>
      ) : null}
      {taxStatus ? (
        <Badge variant="secondary" data-testid="tax-flag">
          {TAX_LABELS[taxStatus]}
        </Badge>
      ) : null}
      {stale ? (
        <Badge variant="destructive" data-testid="stale-flag">
          {STALE_PRICE_LABEL}
        </Badge>
      ) : null}
    </div>
  );
}

/** What a chosen line costs: packs, cost and what is left over. */
export function LineCost({
  line,
  offer,
}: {
  line: Pick<PlanLine, 'packs' | 'cost' | 'leftover' | 'status'>;
  offer: ComparisonOffer | undefined;
}) {
  return (
    <div className="grid gap-0.5 text-sm">
      {line.packs ? (
        <span data-testid="line-packs">
          {describePacks(line.packs, offer?.pack.packType ?? null)}
        </span>
      ) : null}
      <span data-testid="line-cost">
        {line.cost !== null ? formatClp(line.cost) : 'Costo no calculable'}
      </span>
      {line.leftover ? (
        <span className="text-xs text-muted-foreground" data-testid="leftover">
          {describeLeftover(line.leftover)}
        </span>
      ) : null}
    </div>
  );
}

/** The offer a strategy or a selection chose for an item. */
export function ChosenOffer({
  line,
  item,
}: {
  line: PlanLine;
  item: ComparisonItem;
}) {
  const offer = item.offers.find((o) => o.publicationId === line.publicationId);
  if (line.publicationId === null || !offer) {
    return <NoOfferReason reason={line.unassignedReason} />;
  }
  return (
    <div className="grid gap-1" data-testid="chosen-offer">
      <p className="text-sm font-medium break-words">
        {offer.title ?? 'Publicación sin título'}
      </p>
      <p className="text-xs text-muted-foreground">
        {offer.supplierName}
        {offer.code ? ` · Código ${offer.code}` : ''}
        {offer.approved ? ' · Aprobada por ti' : ''}
      </p>
      <LineCost line={line} offer={offer} />
      <PriceFlags
        status={line.status}
        taxStatus={line.cost !== null ? line.taxStatus : null}
        stale={line.stale}
      />
    </div>
  );
}

/** A participating offer, as it was used by the run (HU-050 fixed copy). */
export function ParticipatingOfferRow({ offer }: { offer: ComparisonOffer }) {
  return (
    <li
      className="grid gap-1 rounded-lg border p-2.5 text-sm"
      data-testid="participating-offer"
      data-status={offer.status}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="font-medium break-words">
          {offer.title ?? 'Publicación sin título'}
        </p>
        <Badge variant="outline">{levelLabel(offer)}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        {offer.supplierName} · {offer.sourceName}
        {offer.code ? ` · Código ${offer.code}` : ''}
        {offer.brand ? ` · ${offer.brand}` : ''}
      </p>
      <p>
        {offer.price !== null && offer.status !== 'PRICE_ON_REQUEST'
          ? `${offer.price} ${offer.currency ?? ''}`.trim()
          : 'Precio por consultar'}
        {offer.packs
          ? ` · ${describePacks(offer.packs, offer.pack.packType)}`
          : ''}
        {offer.cost !== null ? ` · costo ${formatClp(offer.cost)}` : ''}
      </p>
      <PriceFlags
        status={offer.status}
        taxStatus={offer.taxStatus}
        stale={offer.stale}
      />
      <p className="text-xs text-muted-foreground">
        {describeStock(offer.stock, offer.verifiedAt)} ·{' '}
        {describeShipping(offer)} · Verificada:{' '}
        {offer.verifiedAt
          ? formatDateTime(offer.verifiedAt)
          : 'sin fecha de verificación'}
      </p>
    </li>
  );
}

export function UnavailableApprovals({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <p className="text-xs text-muted-foreground" data-testid="approval-gone">
      {count === 1
        ? `Una oferta: ${APPROVED_UNAVAILABLE}. No participó.`
        : `${count} ofertas: ${APPROVED_UNAVAILABLE}. No participaron.`}
    </p>
  );
}
