'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api/endpoints';
import { toActionError, type ActionError } from '@/features/lists/errors';

export const AUTOSAVE_DELAY_MS = 800;

export type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

/**
 * Autosave of the free text of a draft (HU-048). Edits are saved a moment
 * after the user stops typing and when the field loses focus; saves run one
 * after another so an older text never overwrites a newer one. `flush`
 * resolves when everything on screen is saved (or failed).
 */
export function useDraftAutosave({
  listId,
  runId,
  draftId,
  initial,
}: {
  listId: string;
  runId: string;
  draftId: string;
  initial: { subject: string; body: string };
}) {
  const [subject, setSubjectState] = useState(initial.subject);
  const [body, setBodyState] = useState(initial.body);
  const [state, setState] = useState<SaveState>('idle');
  const [error, setError] = useState<ActionError | null>(null);
  const latest = useRef({ subject: initial.subject, body: initial.body });
  const saved = useRef({ subject: initial.subject, body: initial.body });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const chain = useRef<Promise<void>>(Promise.resolve());

  const flush = useCallback((): Promise<void> => {
    clearTimeout(timer.current);
    chain.current = chain.current.then(async () => {
      const now = latest.current;
      const patch: { subject?: string; body?: string } = {};
      if (now.subject !== saved.current.subject) patch.subject = now.subject;
      if (now.body !== saved.current.body) patch.body = now.body;
      if (patch.subject === undefined && patch.body === undefined) return;
      setState('saving');
      try {
        await api.updateRfqDraft(listId, runId, draftId, patch);
        saved.current = { ...saved.current, ...patch };
        setError(null);
        setState('saved');
      } catch (failure) {
        setError(toActionError(failure));
        setState('failed');
      }
    });
    return chain.current;
  }, [listId, runId, draftId]);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), AUTOSAVE_DELAY_MS);
  }, [flush]);

  // Leaving the screen saves what is pending instead of losing it.
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      void flush();
    },
    [flush],
  );

  return {
    subject,
    body,
    state,
    error,
    setSubject: (value: string) => {
      latest.current = { ...latest.current, subject: value };
      setSubjectState(value);
      schedule();
    },
    setBody: (value: string) => {
      latest.current = { ...latest.current, body: value };
      setBodyState(value);
      schedule();
    },
    flush,
    getText: () => latest.current,
  };
}
