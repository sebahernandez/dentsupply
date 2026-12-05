import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import type { ComparisonItem, ComparisonRun } from '@/lib/api/types';
import { displayQuantity } from '@/features/lists/labels';
import {
  ChosenOffer,
  ParticipatingOfferRow,
  UnavailableApprovals,
} from './offer-lines';
import { APPROVAL_LEVEL_LABELS, STRATEGY_LABELS } from './labels';

function lineOf(
  run: ComparisonRun,
  strategy: 'minCost' | 'minSuppliers',
  itemId: string,
) {
  return run.strategies[strategy].plan.lines.find((l) => l.itemId === itemId);
}

function VariantsNote({ item }: { item: ComparisonItem }) {
  if (item.variants.length <= 1) return null;
  const chosen = item.variants.filter((v) => v.chosen);
  return (
    <p className="text-xs text-muted-foreground" data-testid="variants-note">
      Variantes en los resultados: {item.variants.map((v) => v.name).join(', ')}
      .{' '}
      {chosen.length > 0
        ? `Aceptadas: ${chosen.map((v) => v.name).join(', ')}.`
        : 'Todavía no elegiste ninguna.'}
    </p>
  );
}

function RunItem({ run, item }: { run: ComparisonRun; item: ComparisonItem }) {
  const href = `/lists/${run.listId}/versions/${run.versionNumber}#item-${item.itemId}`;
  const cost = lineOf(run, 'minCost', item.itemId);
  const suppliers = lineOf(run, 'minSuppliers', item.itemId);
  const quantity = displayQuantity(item.quantity);
  return (
    <li
      className="grid gap-3 rounded-xl border p-3"
      data-testid="run-item"
      data-position={item.position}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-medium break-words">
          <span className="mr-2 text-xs font-normal text-muted-foreground">
            #{item.position}
          </span>
          {item.description}
        </h3>
        <Badge variant="secondary">
          {quantity}
          {item.unit ? ` ${item.unit}` : ''}
        </Badge>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {(
          [
            ['minCost', 'MIN_COST', cost],
            ['minSuppliers', 'MIN_SUPPLIERS', suppliers],
          ] as const
        ).map(([key, strategy, line]) => (
          <div
            key={key}
            className="grid content-start gap-1 rounded-lg bg-muted/40 p-2.5"
            data-testid={`item-${key}`}
          >
            <p className="text-xs font-medium text-muted-foreground">
              {STRATEGY_LABELS[strategy]}
            </p>
            {line ? <ChosenOffer line={line} item={item} /> : null}
          </div>
        ))}
      </div>
      <VariantsNote item={item} />
      <UnavailableApprovals count={item.approvalsUnavailable.length} />
      {item.offers.length > 0 ? (
        <details data-testid="participating">
          <summary className="cursor-pointer text-sm font-medium">
            Ofertas que participaron ({item.offers.length})
          </summary>
          <ul className="mt-2 grid gap-2" aria-label="Ofertas que participaron">
            {item.offers.map((offer) => (
              <ParticipatingOfferRow key={offer.publicationId} offer={offer} />
            ))}
          </ul>
        </details>
      ) : null}
      {item.nonParticipating.count > 0 ||
      item.nonParticipating.notChosenVariant > 0 ? (
        <div className="grid gap-1.5 text-sm" data-testid="non-participating">
          {item.nonParticipating.count > 0 ? (
            <p>
              {item.nonParticipating.count}{' '}
              {item.nonParticipating.count === 1
                ? 'oferta no participó'
                : 'ofertas no participaron'}
              : necesitan tu aprobación para este ítem.
            </p>
          ) : null}
          {item.nonParticipating.notChosenVariant > 0 ? (
            <p>
              {item.nonParticipating.notChosenVariant}{' '}
              {item.nonParticipating.notChosenVariant === 1
                ? 'oferta quedó fuera'
                : 'ofertas quedaron fuera'}{' '}
              por pertenecer a una variante que no elegiste.
            </p>
          ) : null}
          {item.nonParticipating.availableToApprove.length > 0 ? (
            <ul
              className="grid gap-1 text-xs text-muted-foreground"
              aria-label="Ofertas que puedes aprobar"
            >
              {item.nonParticipating.availableToApprove.map((offer) => (
                <li
                  key={offer.publicationId}
                  data-testid="available-to-approve"
                >
                  {offer.title ?? 'Publicación sin título'} ·{' '}
                  {offer.supplierName} · {APPROVAL_LEVEL_LABELS[offer.level]}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-xs text-muted-foreground">
            Aprueba o elige variantes en la{' '}
            <Link href={href} className="underline underline-offset-4">
              versión {run.versionNumber} de la lista
            </Link>{' '}
            y compara de nuevo: esta comparación no cambia.
          </p>
        </div>
      ) : null}
    </li>
  );
}

/** Every item with what each strategy chose for it, or why nothing (HU-044). */
export function RunItems({ run }: { run: ComparisonRun }) {
  return (
    <section className="grid gap-3" aria-labelledby="run-items-heading">
      <h2 id="run-items-heading" className="font-heading text-lg">
        Detalle por ítem
      </h2>
      <ul className="grid gap-3" aria-label="Ítems de la comparación">
        {run.items.map((item) => (
          <RunItem key={item.itemId} run={run} item={item} />
        ))}
      </ul>
    </section>
  );
}
