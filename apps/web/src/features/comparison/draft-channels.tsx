'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/features/lists/error-alert';
import { toActionError, type ActionError } from '@/features/lists/errors';
import { CHANNEL_LABELS } from '@/features/search/labels';
import { api } from '@/lib/api/endpoints';
import type {
  ContactChannelKind,
  DraftChannelLink,
  DraftChannels,
  RfqDraft,
} from '@/lib/api/types';
import { OPEN_NOTICE, TOO_LONG_WARNING } from './labels';
import { copyToClipboard, openExternal } from './open-link';

const OPEN_LABELS: Record<ContactChannelKind, string> = {
  WHATSAPP: 'Abrir en WhatsApp',
  EMAIL: 'Abrir en correo',
  PHONE: 'Abrir teléfono',
  PRODUCT_PAGE: 'Abrir página del producto',
};

/**
 * The supplier's registered channels for a draft (HU-049). Nothing opens on
 * its own: each button is the user's own action, it records a private note
 * that the channel was opened, and the page never says the message was sent
 * or received (it cannot know). "Copiar texto" is always there.
 */
export function DraftChannelsPanel({
  listId,
  runId,
  draftId,
  getText,
  flush,
  onOpened,
}: {
  listId: string;
  runId: string;
  draftId: string;
  /** The text as it is on screen now (it may not be saved yet). */
  getText: () => { subject: string; body: string };
  /** Saves pending edits so the links are built from what the user sees. */
  flush: () => Promise<void>;
  onOpened: (draft: RfqDraft) => void;
}) {
  const [channels, setChannels] = useState<DraftChannels | null>(null);
  const [loadError, setLoadError] = useState<ActionError | null>(null);
  const [chosen, setChosen] = useState<
    Partial<Record<ContactChannelKind, string>>
  >({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const [tooLong, setTooLong] = useState<DraftChannelLink | null>(null);
  const warning = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api
      .draftChannels(listId, runId, draftId, { signal: controller.signal })
      .then(
        (answer) => setChannels(answer),
        (failure: unknown) => {
          if (!controller.signal.aborted) setLoadError(toActionError(failure));
        },
      );
    return () => controller.abort();
  }, [listId, runId, draftId]);

  useEffect(() => {
    if (tooLong) warning.current?.focus();
  }, [tooLong]);

  async function copy() {
    const { subject, body } = getText();
    setCopied(
      (await copyToClipboard(`${subject}\n\n${body}`)) ? 'ok' : 'failed',
    );
  }

  async function open(channelId: string, withoutText: boolean) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const answer = await api.openDraftChannel(
        listId,
        runId,
        draftId,
        channelId,
        withoutText,
      );
      onOpened(answer.draft);
      if (openExternal(answer.href)) {
        setNotice(OPEN_NOTICE);
      } else {
        setError({
          message: 'No pudimos abrir ese enlace de forma segura.',
          reference: null,
        });
      }
    } catch (failure) {
      setError(toActionError(failure));
    } finally {
      setBusy(false);
    }
  }

  /** Saves the text, checks the length of the link it makes, then opens. */
  async function tryOpen(link: DraftChannelLink, source: HTMLElement | null) {
    trigger.current = source;
    setBusy(true);
    setError(null);
    setCopied(null);
    setTooLong(null);
    try {
      await flush();
      const fresh = await api.draftChannels(listId, runId, draftId);
      setChannels(fresh);
      const current = [...fresh.whatsapp, ...fresh.email, ...fresh.others].find(
        (candidate) => candidate.channelId === link.channelId,
      );
      if (current?.tooLong) {
        setTooLong(current);
        setBusy(false);
        return;
      }
    } catch (failure) {
      setError(toActionError(failure));
      setBusy(false);
      return;
    }
    await open(link.channelId, false);
  }

  async function copyAndOpenWithoutText(link: DraftChannelLink) {
    await copy();
    setTooLong(null);
    await open(link.channelId, true);
  }

  function dismissWarning() {
    setTooLong(null);
    trigger.current?.focus();
  }

  if (loadError) return <ErrorAlert error={loadError} />;
  if (!channels) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        Cargando canales de contacto…
      </p>
    );
  }
  const hasMessaging =
    channels.whatsapp.length > 0 || channels.email.length > 0;
  return (
    <div className="grid gap-3" data-testid="draft-channels">
      {!hasMessaging ? (
        <p className="text-sm text-muted-foreground" data-testid="no-messaging">
          Este proveedor no tiene un WhatsApp ni un correo registrados.
          {channels.others.length > 0
            ? ' Puedes usar sus otros canales o copiar el texto.'
            : ' Puedes copiar el texto y enviarlo por otro medio.'}
        </p>
      ) : null}
      <div className="flex flex-wrap items-start gap-3">
        {(
          [
            ['WHATSAPP', channels.whatsapp],
            ['EMAIL', channels.email],
          ] as const
        ).map(([kind, links]) =>
          links.length === 0 ? null : (
            <KindGroup
              key={kind}
              kind={kind}
              links={links}
              chosen={chosen[kind]}
              disabled={busy}
              onChoose={(channelId) =>
                setChosen((current) => ({ ...current, [kind]: channelId }))
              }
              onOpen={(link, source) => void tryOpen(link, source)}
            />
          ),
        )}
        {channels.others.length > 0 ? (
          <ul className="flex flex-wrap gap-2" aria-label="Otros canales">
            {channels.others.map((link) => (
              <li key={link.channelId}>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={(event) => void tryOpen(link, event.currentTarget)}
                >
                  {OPEN_LABELS[link.kind]}
                  <span className="sr-only">: </span>
                  <span className="font-normal text-muted-foreground">
                    {link.value}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          onClick={() => void copy()}
          data-testid="copy-text"
        >
          Copiar texto
        </Button>
      </div>
      <p
        role="status"
        aria-live="polite"
        className="text-xs text-muted-foreground"
        data-testid="copy-status"
      >
        {copied === 'ok'
          ? 'Texto copiado: el asunto y el cuerpo están en tu portapapeles.'
          : copied === 'failed'
            ? 'No pudimos copiar el texto. Selecciónalo y cópialo a mano.'
            : ''}
      </p>
      {tooLong ? (
        <div
          ref={warning}
          tabIndex={-1}
          role="alert"
          className="grid gap-2 rounded-md border border-amber-500/60 bg-amber-500/10 p-3 text-sm outline-none"
          data-testid="too-long"
        >
          <p>{TOO_LONG_WARNING}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void copyAndOpenWithoutText(tooLong)}
            >
              Copiar texto y abrir {CHANNEL_LABELS[tooLong.kind]} sin texto
            </Button>
            <Button size="sm" variant="outline" onClick={dismissWarning}>
              Cancelar
            </Button>
          </div>
        </div>
      ) : null}
      {error ? <ErrorAlert error={error} /> : null}
      <p
        role="status"
        aria-live="polite"
        className="text-sm"
        data-testid="open-notice"
      >
        {notice}
      </p>
    </div>
  );
}

/** One channel type: a single button, or a choice of number first. */
function KindGroup({
  kind,
  links,
  chosen,
  disabled,
  onChoose,
  onOpen,
}: {
  kind: 'WHATSAPP' | 'EMAIL';
  links: DraftChannelLink[];
  chosen: string | undefined;
  disabled: boolean;
  onChoose: (channelId: string) => void;
  onOpen: (link: DraftChannelLink, source: HTMLElement | null) => void;
}) {
  const label = OPEN_LABELS[kind];
  const only = links.length === 1 ? links[0] : undefined;
  const selected = only ?? links.find((link) => link.channelId === chosen);
  const legend =
    kind === 'WHATSAPP' ? 'Elige el número de WhatsApp' : 'Elige el correo';
  return (
    <div className="grid gap-2" data-testid={`kind-${kind}`}>
      {links.length > 1 ? (
        <fieldset className="grid gap-1">
          <legend className="text-xs text-muted-foreground">{legend}</legend>
          {links.map((link) => (
            <label
              key={link.channelId}
              className="flex items-center gap-2 text-sm"
            >
              <input
                type="radio"
                name={`choose-${kind}`}
                value={link.channelId}
                checked={chosen === link.channelId}
                onChange={() => onChoose(link.channelId)}
              />
              {link.value}
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="text-xs text-muted-foreground">{only?.value}</p>
      )}
      <Button
        size="sm"
        className="w-fit"
        disabled={disabled || !selected}
        onClick={(event) => selected && onOpen(selected, event.currentTarget)}
      >
        {label}
      </Button>
    </div>
  );
}
