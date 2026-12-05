'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/features/lists/error-alert';
import { toActionError, type ActionError } from '@/features/lists/errors';
import type { ComparisonControls } from './controls';
import { APPROVED_UNAVAILABLE } from './labels';
import { VariantChoicePanel } from './variant-choice-panel';

/**
 * What a version item needs before comparing: the choice of variants and the
 * approvals whose offer is no longer among the results ("aprobada, ya no
 * disponible"). The approvals of the offers themselves sit in each offer.
 */
export function ItemComparisonControls({
  itemId,
  controls,
}: {
  itemId: string;
  controls: ComparisonControls;
}) {
  const entry = controls.variantItems.find((v) => v.itemId === itemId);
  const gone = controls.approvals.filter(
    (a) => a.itemId === itemId && !a.available,
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<ActionError | null>(null);
  if (!entry && gone.length === 0) return null;

  async function revoke(publicationId: string) {
    setBusy(publicationId);
    setError(null);
    try {
      await controls.revoke(itemId, publicationId);
    } catch (failure) {
      setError(toActionError(failure));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-2" data-testid="item-comparison-controls">
      {entry && entry.variants.length > 1 ? (
        <VariantChoicePanel
          key={entry.variants
            .map((v) => `${v.variantId}:${v.chosen}`)
            .join('|')}
          entry={entry}
          controls={controls}
        />
      ) : null}
      {gone.length > 0 ? (
        <ul className="grid gap-1" aria-label="Aprobaciones sin efecto">
          {gone.map((approval) => (
            <li
              key={approval.id}
              className="flex flex-wrap items-center gap-2 text-sm"
              data-testid="approval-unavailable"
            >
              <span>Una oferta: {APPROVED_UNAVAILABLE}. No participa.</span>
              <Button
                size="sm"
                variant="outline"
                disabled={busy === approval.publicationId}
                onClick={() => void revoke(approval.publicationId)}
              >
                Revocar aprobación
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <ErrorAlert error={error} /> : null}
    </div>
  );
}
