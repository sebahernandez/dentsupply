'use client';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import type { ReprocessCounts } from '@/lib/api/types';

function items(count: number): string {
  return `${count} ${count === 1 ? 'ítem' : 'ítems'}`;
}

/**
 * Reprocessing a draft replaces the extracted items, edits included (HU-023).
 * It only runs when the owner confirms; items added by hand are kept.
 */
export function ReprocessDialog({
  counts,
  pending,
  onCancel,
  onConfirm,
}: {
  /** Null while the dialog is closed. */
  counts: ReprocessCounts | null;
  pending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog
      open={counts !== null}
      onOpenChange={(open) => {
        if (!open && !pending) onCancel();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>¿Volver a procesar el archivo?</AlertDialogTitle>
          <AlertDialogDescription>
            La extracción nueva reemplazará los{' '}
            {items(counts?.extractedItems ?? 0)} extraídos
            {counts && counts.editedItems > 0
              ? `, incluidos ${items(counts.editedItems)} que editaste`
              : ''}
            . Los {items(counts?.manualItems ?? 0)} que agregaste a mano se
            conservan.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancelar</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={onConfirm}
          >
            {pending ? 'Procesando…' : 'Reemplazar y reprocesar'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
