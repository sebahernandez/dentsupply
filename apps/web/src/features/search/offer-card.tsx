'use client';

import { useId, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ReportMatchButton } from '@/features/catalog-report/report-match-button';
import {
  describePrice,
  describeShipping,
  describeStock,
  describeTax,
} from '@/features/catalog-review/labels';
import type { SearchOffer } from '@/lib/api/types';
import { formatDateTime, formatRelativeTime } from '@/lib/format';
import { ContactChannels } from './contact-channels';
import { EvidenceSection } from './evidence-section';
import { DATA_ORIGIN_LABELS, STALE_LABEL } from './labels';
import { MatchLevelBadge } from './match-level-badge';

export const NO_VERIFICATION_DATE = 'Sin fecha de verificación';

/** Pack as declared: only what the source said (never assumed). */
export function describePack(pack: SearchOffer['pack']): string | null {
  const parts = [
    pack.packType,
    pack.unitsPerPack !== null
      ? `${pack.unitsPerPack} ${pack.unitsPerPack === 1 ? 'unidad' : 'unidades'}`
      : null,
    pack.contentPerUnit
      ? `${pack.contentPerUnit.amount} ${pack.contentPerUnit.unit} por unidad`
      : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * One offer of a search result (HU-004, HU-005, HU-006): level and
 * explanation, price, stock and shipping exactly as the source declared them,
 * its source and last verification date, and a detail with the evidence and
 * the contact channels.
 */
export function OfferCard({
  offer,
  canReport,
  now,
  actions,
}: {
  offer: SearchOffer;
  /** Signed-in professionals with a complete profile (HU-029). */
  canReport: boolean;
  /** Clock for "Verificado hace …"; injectable for tests. */
  now?: Date;
  /** Extra actions of the screen that shows the offer (approval, HU-046). */
  actions?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [clock] = useState(() => now ?? new Date());
  const detailId = useId();
  const pack = describePack(offer.pack);
  // Alternatives are linked to another product on purpose; only a match the
  // platform made can be reported as wrong.
  const reportable =
    canReport && (offer.level === 'EXACT' || offer.level === 'POSSIBLE');

  return (
    <li
      className="grid gap-3 rounded-lg border p-3"
      data-testid="offer"
      data-level={offer.level ?? 'NONE'}
      data-stale={offer.stale ? 'true' : 'false'}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <MatchLevelBadge level={offer.level} />
        {offer.stale ? (
          <Badge variant="destructive" data-testid="stale-badge">
            {STALE_LABEL}
          </Badge>
        ) : null}
      </div>
      <p className="text-sm font-medium break-words">
        {offer.title ?? 'Publicación sin título'}
      </p>
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <Fact label="Precio por envase">
          {describePrice(offer)}
          {offer.price !== null ? ` · ${describeTax(offer)}` : ''}
        </Fact>
        {offer.price !== null && !offer.stale && offer.verifiedAt ? (
          <Fact label="Verificación del precio">
            <span data-testid="verified-ago">
              Verificado {formatRelativeTime(offer.verifiedAt, clock)}
            </span>
          </Fact>
        ) : null}
        {offer.pricePerUnit !== null ? (
          <Fact label="Precio por unidad">
            {offer.pricePerUnit}
            {offer.currency ? ` ${offer.currency}` : ''}
          </Fact>
        ) : null}
        {pack ? <Fact label="Presentación">{pack}</Fact> : null}
        <Fact label="Stock">
          {describeStock(offer.stock, offer.verifiedAt)}
        </Fact>
        <Fact label="Despacho">{describeShipping(offer)}</Fact>
        <Fact label="Fuente">
          {offer.supplierName} · {offer.sourceName}
        </Fact>
        <Fact label="Origen del dato">
          <span data-testid="data-origin">
            {DATA_ORIGIN_LABELS[offer.dataOrigin]}
          </span>
        </Fact>
        <Fact label="Última verificación">
          {offer.verifiedAt
            ? formatDateTime(offer.verifiedAt)
            : NO_VERIFICATION_DATE}
        </Fact>
      </dl>
      {offer.stale ? (
        <p className="text-sm text-destructive" data-testid="stale-note">
          {STALE_LABEL}: el precio no se verificó en las últimas 72 horas o la
          última actualización de esta fuente falló. Última verificación:{' '}
          {offer.verifiedAt
            ? formatDateTime(offer.verifiedAt)
            : NO_VERIFICATION_DATE}
          .
        </p>
      ) : null}
      {offer.level === 'POSSIBLE' && offer.differences.length > 0 ? (
        <div
          className="rounded-md border border-amber-500/60 bg-amber-500/10 p-2 text-sm"
          data-testid="differences"
        >
          <p className="font-medium">No se pudo confirmar:</p>
          <ul className="list-disc pl-5">
            {offer.differences.map((difference) => (
              <li key={difference.key}>{difference.label}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          aria-expanded={open}
          aria-controls={detailId}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? 'Ocultar detalle' : 'Ver detalle y contacto'}
        </Button>
        {reportable ? (
          <ReportMatchButton publicationId={offer.publicationId} />
        ) : null}
      </div>
      {actions}
      {open ? (
        <div
          id={detailId}
          className="grid gap-4 border-t pt-3"
          data-testid="offer-detail"
        >
          <section className="grid gap-2" aria-label="Evidencia">
            <h4 className="text-sm font-medium">En qué se basa</h4>
            <EvidenceSection offer={offer} />
          </section>
          <section className="grid gap-2" aria-label="Contacto">
            <h4 className="text-sm font-medium">Contactar al proveedor</h4>
            <ContactChannels
              channels={offer.contact.channels}
              message={offer.contact.message}
            />
          </section>
        </div>
      ) : null}
    </li>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}
