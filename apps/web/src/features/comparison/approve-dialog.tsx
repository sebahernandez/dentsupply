'use client';

import { useId, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  describePrice,
  describeShipping,
  describeStock,
  describeTax,
} from '@/features/catalog-review/labels';
import { ErrorAlert } from '@/features/lists/error-alert';
import { toActionError, type ActionError } from '@/features/lists/errors';
import { EvidenceSection } from '@/features/search/evidence-section';
import { MatchLevelBadge } from '@/features/search/match-level-badge';
import type { SearchOffer } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import { ALTERNATIVE_NOT_EQUIVALENT } from './labels';

/**
 * Approving an offer that is not an exact match (HU-046): the owner first
 * sees the differences and the evidence; an alternative also shows the
 * non-equivalence warning and needs one more explicit confirmation. The
 * approval is for ONE item of this version and changes nothing else.
 */
export function ApproveDialog({
  offer,
  itemDescription,
  onApprove,
}: {
  offer: SearchOffer;
  itemDescription: string;
  onApprove: (confirmNotEquivalent: boolean) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const checkId = useId();
  const alternative = offer.level === 'ALTERNATIVE';

  async function approve() {
    setPending(true);
    setError(null);
    try {
      await onApprove(alternative && confirmed);
      setOpen(false);
    } catch (failure) {
      setError(toActionError(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setConfirmed(false);
          setError(null);
        }
      }}
    >
      <DialogTrigger
        render={
          <Button
            size="sm"
            variant="outline"
            aria-label={`Aprobar «${offer.title ?? 'Publicación sin título'}» para este ítem`}
          />
        }
      >
        Aprobar para este ítem
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Aprobar esta oferta para el ítem</DialogTitle>
          <DialogDescription>
            «{itemDescription}». Una oferta que no es una coincidencia exacta
            solo participa en las comparaciones de esta versión si la apruebas.
            La aprobación es solo para este ítem: no cambia el catálogo, no crea
            equivalencias y no afecta a otros usuarios.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 text-sm" data-testid="approve-detail">
          <p className="font-medium break-words">
            {offer.title ?? 'Publicación sin título'}
          </p>
          <MatchLevelBadge level={offer.level} />
          <p className="text-muted-foreground">
            {offer.supplierName} · {offer.sourceName} · {describePrice(offer)}
            {offer.price !== null ? ` · ${describeTax(offer)}` : ''} ·{' '}
            {describeStock(offer.stock, offer.verifiedAt)} ·{' '}
            {describeShipping(offer)} ·{' '}
            {offer.verifiedAt
              ? `Verificada ${formatDateTime(offer.verifiedAt)}`
              : 'Sin fecha de verificación'}
          </p>
          {offer.differences.length > 0 ? (
            <div
              className="rounded-md border border-amber-500/60 bg-amber-500/10 p-2"
              data-testid="approve-differences"
            >
              <p className="font-medium">No se pudo confirmar:</p>
              <ul className="list-disc pl-5">
                {offer.differences.map((difference) => (
                  <li key={difference.key}>{difference.label}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <section className="grid gap-1.5" aria-label="Evidencia">
            <h4 className="font-medium">En qué se basa</h4>
            <EvidenceSection offer={offer} />
          </section>
          {alternative ? (
            <div
              className="grid gap-2 rounded-md border border-destructive/50 bg-destructive/10 p-2"
              data-testid="alternative-warning"
            >
              <p>{ALTERNATIVE_NOT_EQUIVALENT}</p>
              <label htmlFor={checkId} className="flex items-start gap-2">
                <input
                  id={checkId}
                  type="checkbox"
                  className="mt-0.5"
                  checked={confirmed}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                <span>
                  Entiendo que no es equivalente y quiero usarla en este ítem.
                </span>
              </label>
            </div>
          ) : null}
          {error ? <ErrorAlert error={error} /> : null}
        </div>
        <DialogFooter>
          <DialogClose>Cancelar</DialogClose>
          <Button
            disabled={pending || (alternative && !confirmed)}
            onClick={() => void approve()}
          >
            {pending ? 'Aprobando…' : 'Aprobar para este ítem'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The state of an offer's approval in the offer card. */
export function ApprovalBadge({ approvedAt }: { approvedAt: string }) {
  return (
    <Badge variant="default" data-testid="approved-badge">
      Aprobada para este ítem · {formatDateTime(approvedAt)}
    </Badge>
  );
}
