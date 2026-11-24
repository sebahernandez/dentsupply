'use client';

import { useRef, useState, type FormEvent } from 'react';
import {
  FormError,
  StatusMessage,
  TextAreaField,
} from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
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
import { useFocusFirstError } from '@/hooks/use-focus-first-error';

/** Same limit as the API (`reportSchema`). */
export const REPORT_COMMENT_MAX_LENGTH = 1000;

export const REPORT_THANKS = 'Gracias, revisaremos esta coincidencia';

export interface ReportMatchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  /** The report was received (a repeated report looks the same). */
  reported: boolean;
  formError?: string;
  commentError?: string;
  /** Label of the button that opens the dialog. */
  triggerLabel?: string;
  onSubmit: (comment: string) => void;
}

/** Presentational dialog of the professional's "report this match" flow. */
export function ReportMatchDialog({
  open,
  onOpenChange,
  pending,
  reported,
  formError,
  commentError,
  triggerLabel = 'Reportar coincidencia',
  onSubmit,
}: ReportMatchDialogProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [comment, setComment] = useState('');
  const hasErrors = Boolean(formError || commentError);
  useFocusFirstError(formRef, hasErrors ? { formError, commentError } : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(comment);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger
        render={<Button variant="outline" size="sm" disabled={reported} />}
      >
        {reported ? 'Coincidencia reportada' : triggerLabel}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reportar una coincidencia incorrecta</DialogTitle>
          <DialogDescription>
            Si esta publicación no corresponde al producto con el que aparece
            asociada, avísanos. El equipo de DentSupply la revisará. Tu
            identidad no se muestra a los proveedores.
          </DialogDescription>
        </DialogHeader>
        {reported ? (
          <>
            <StatusMessage tone="success">{REPORT_THANKS}</StatusMessage>
            <DialogFooter>
              <DialogClose>Cerrar</DialogClose>
            </DialogFooter>
          </>
        ) : (
          <form
            ref={formRef}
            onSubmit={handleSubmit}
            noValidate
            className="grid gap-4"
            aria-label="Reportar coincidencia"
          >
            <FormError>{formError}</FormError>
            <TextAreaField
              name="comment"
              label="Comentario (opcional)"
              hint={`Cuéntanos qué está mal. Máximo ${REPORT_COMMENT_MAX_LENGTH} caracteres.`}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              error={commentError}
            />
            <DialogFooter>
              <DialogClose>Cancelar</DialogClose>
              <SubmitButton pending={pending} pendingLabel="Enviando…">
                Enviar reporte
              </SubmitButton>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
