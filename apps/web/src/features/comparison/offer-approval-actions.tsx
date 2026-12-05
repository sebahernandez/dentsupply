'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/features/lists/error-alert';
import { toActionError, type ActionError } from '@/features/lists/errors';
import type { SearchOffer } from '@/lib/api/types';
import { ApprovalBadge, ApproveDialog } from './approve-dialog';
import type { ComparisonControls } from './controls';

/**
 * The approval of one offer inside a version item (HU-046). Exact matches
 * take part without approval and show nothing here; every other offer
 * (possible, alternative, unclassified) can be approved for this item or have
 * its approval revoked. Revoking never changes comparisons already made.
 */
export function OfferApprovalActions({
  offer,
  itemId,
  itemDescription,
  controls,
}: {
  offer: SearchOffer;
  itemId: string;
  itemDescription: string;
  controls: ComparisonControls;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  if (offer.level === 'EXACT') return null;
  const approval = controls.approvals.find(
    (a) => a.itemId === itemId && a.publicationId === offer.publicationId,
  );

  async function revoke() {
    setBusy(true);
    setError(null);
    try {
      await controls.revoke(itemId, offer.publicationId);
    } catch (failure) {
      setError(toActionError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-2" data-testid="approval-actions">
      {approval ? (
        <div className="flex flex-wrap items-center gap-2">
          <ApprovalBadge approvedAt={approval.approvedAt} />
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void revoke()}
            aria-label={`Revocar la aprobación de «${offer.title ?? 'Publicación sin título'}»`}
          >
            Revocar aprobación
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <ApproveDialog
            offer={offer}
            itemDescription={itemDescription}
            onApprove={(confirm) =>
              controls.approve(itemId, offer.publicationId, confirm)
            }
          />
          <span className="text-xs text-muted-foreground">
            No participa en la comparación hasta que la apruebes.
          </span>
        </div>
      )}
      {error ? <ErrorAlert error={error} /> : null}
    </div>
  );
}
