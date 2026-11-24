'use client';

import { useState } from 'react';
import { api } from '@/lib/api/endpoints';
import { isApiError } from '@/lib/api/client';
import { describeError } from '@/lib/errors/messages';
import { ReportMatchDialog } from './report-match-dialog';

export const REPORT_UNAVAILABLE =
  'Esta publicación ya no está disponible para reportar.';

/** Maps a failed report to the message of the dialog. */
export function describeReportFailure(error: unknown): {
  formError?: string;
  commentError?: string;
} {
  if (isApiError(error) && error.status === 404) {
    return { formError: REPORT_UNAVAILABLE };
  }
  const failure = describeError(error);
  return { formError: failure.formError, commentError: failure.fields.comment };
}

/**
 * "Report this match" for professionals (HU-029): optional comment, one
 * answer for a new and a repeated report, and the identity of the reporter is
 * never shown to anyone but is not needed here. Exported for the search and
 * comparison screens of task 05; it does not depend on any page.
 */
export function ReportMatchButton({
  publicationId,
  triggerLabel,
}: {
  publicationId: string;
  triggerLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [reported, setReported] = useState(false);
  const [failure, setFailure] = useState<
    ReturnType<typeof describeReportFailure>
  >({});

  async function submit(comment: string) {
    setPending(true);
    setFailure({});
    try {
      const trimmed = comment.trim();
      await api.reportMatch(publicationId, trimmed ? { comment: trimmed } : {});
      setReported(true);
    } catch (error) {
      setFailure(describeReportFailure(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <ReportMatchDialog
      open={open}
      onOpenChange={setOpen}
      pending={pending}
      reported={reported}
      formError={failure.formError}
      commentError={failure.commentError}
      triggerLabel={triggerLabel}
      onSubmit={submit}
    />
  );
}
