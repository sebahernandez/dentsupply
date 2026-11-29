'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { NotFoundView } from '@/components/layout/not-found-view';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { Button } from '@/components/ui/button';
import { usePolledResource } from '@/hooks/use-polled-resource';
import { isApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type {
  ConfirmationBlockedDetail,
  ItemFieldPatch,
  ListDetail,
  ListItemView,
  ReprocessCounts,
} from '@/lib/api/types';
import { errorMessage, messageForCode } from '@/lib/errors/messages';
import { AddItemForm } from './add-item-form';
import { ConfirmPanel } from './confirm-panel';
import { startDownload } from './download';
import { ErrorAlert } from './error-alert';
import {
  referenceOf,
  toActionError,
  toFieldFailure,
  type ActionError,
} from './errors';
import { FailedPanel } from './failed-panel';
import type { ItemActions, ItemOutcome } from './item-actions';
import { ItemList } from './item-list';
import { ListHeader } from './list-header';
import { ProcessingPanel } from './processing-panel';
import { ReprocessDialog } from './reprocess-dialog';
import { NoticesPanel, WarningsPanel } from './warnings-panel';

const isProcessing = (detail: ListDetail) =>
  detail.list.status === 'UPLOADED' || detail.list.status === 'PROCESSING';

function replaceItem(detail: ListDetail, item: ListItemView): ListDetail {
  return {
    ...detail,
    items: detail.items.map((current) =>
      current.id === item.id ? item : current,
    ),
  };
}

/**
 * One list of the owner (HU-017, HU-019..HU-023): its processing status
 * (polled while it runs), the review and editing of its items, and the
 * confirmation. A confirmed list opens on its latest version. A list that is
 * not the caller's answers 404 and is shown as "not found" (HU-015).
 */
export function ListDetailContainer({ listId }: { listId: string }) {
  const router = useRouter();
  const load = useCallback(
    (signal: AbortSignal) => api.list(listId, { signal }),
    [listId],
  );
  const { resource, refreshFailed, reload, setData, patchData } =
    usePolledResource(load, isProcessing);

  const [onlyNeedsReview, setOnlyNeedsReview] = useState(false);
  const [actionError, setActionError] = useState<ActionError | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [warningBusy, setWarningBusy] = useState<string | null>(null);
  const [reprocessCounts, setReprocessCounts] =
    useState<ReprocessCounts | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<ActionError | null>(null);
  const [blocked, setBlocked] = useState<{
    message: string;
    detail: ConfirmationBlockedDetail | null;
  } | null>(null);

  // Next keeps a route mounted (hidden) when the user navigates away, and shows
  // it again with its state. Transient state must not outlive the visit: a
  // confirmation that navigated away would otherwise come back "confirming".
  useEffect(
    () => () => {
      setConfirming(false);
      setConfirmError(null);
      setBlocked(null);
      setActionError(null);
      setReprocessCounts(null);
      setBusy(false);
    },
    [],
  );

  const status = resource.status === 'ready' ? resource.data.list.status : null;
  const latestVersion =
    resource.status === 'ready' ? resource.data.list.latestVersion : null;
  useEffect(() => {
    if (status === 'CONFIRMED' && latestVersion !== null) {
      router.replace(`/lists/${listId}/versions/${latestVersion}`);
    }
  }, [status, latestVersion, listId, router]);

  // ----------------------------------------------------------- item actions
  const perform = useCallback(
    async (
      run: () => Promise<{ item: ListItemView }>,
    ): Promise<ItemOutcome> => {
      try {
        const { item } = await run();
        patchData((data) => replaceItem(data, item));
        reload();
        return { ok: true, item };
      } catch (error) {
        if (isApiError(error) && error.code === 'ITEM_CHANGED') {
          const current = (error.extra.current ?? null) as ListItemView | null;
          if (current) patchData((data) => replaceItem(data, current));
          reload();
          return { ok: false, kind: 'conflict', current };
        }
        const failure = toFieldFailure(error);
        if (isApiError(error) && Object.keys(failure.fields).length > 0) {
          return { ok: false, kind: 'fields', fields: failure.fields };
        }
        return { ok: false, kind: 'error', error: toActionError(error) };
      }
    },
    [patchData, reload],
  );

  const itemActions: ItemActions = {
    save: (item, version, patch) =>
      perform(() => api.updateListItem(listId, item.id, { ...patch, version })),
    remove: (item, version) =>
      perform(() => api.deleteListItem(listId, item.id, version)),
    restore: (item, version) =>
      perform(() => api.restoreListItem(listId, item.id, version)),
    revert: (item, version) =>
      perform(() => api.revertListItem(listId, item.id, version)),
    confirmReason: (item, code, version) =>
      perform(() => api.confirmListReason(listId, item.id, code, version)),
  };

  // ----------------------------------------------------------- list actions
  async function guarded(work: () => Promise<void>) {
    setBusy(true);
    setActionError(null);
    try {
      await work();
    } catch (error) {
      setActionError(toActionError(error));
    } finally {
      setBusy(false);
    }
  }

  async function rename(name: string): Promise<string | null> {
    try {
      const saved = await api.renameList(listId, name);
      patchData((data) => ({
        ...data,
        list: { ...data.list, name: saved.name },
      }));
      return null;
    } catch (error) {
      const failure = toFieldFailure(error);
      return (
        failure.fields.name ?? failure.form?.message ?? errorMessage(error)
      );
    }
  }

  async function remove(): Promise<void> {
    try {
      await api.deleteList(listId);
      router.push('/lists');
    } catch (error) {
      setActionError(toActionError(error));
    }
  }

  async function openOriginal() {
    setDownloading(true);
    setActionError(null);
    try {
      const { url } = await api.listFileLink(listId);
      startDownload(url);
    } catch (error) {
      setActionError(toActionError(error));
    } finally {
      setDownloading(false);
    }
  }

  async function reprocess(confirmReplace: boolean) {
    await guarded(async () => {
      try {
        setData(await api.reprocessList(listId, confirmReplace));
        setReprocessCounts(null);
      } catch (error) {
        if (
          isApiError(error) &&
          error.code === 'REPROCESS_CONFIRMATION_REQUIRED'
        ) {
          const { extractedItems, editedItems, manualItems } =
            error.extra as Partial<ReprocessCounts>;
          setReprocessCounts({
            extractedItems: extractedItems ?? 0,
            editedItems: editedItems ?? 0,
            manualItems: manualItems ?? 0,
          });
          return;
        }
        setReprocessCounts(null);
        throw error;
      }
    });
  }

  async function continueManually() {
    await guarded(async () => setData(await api.continueListManually(listId)));
  }

  async function resolveWarning(id: string) {
    setWarningBusy(id);
    setActionError(null);
    try {
      await api.resolveListWarning(listId, id);
      patchData((data) => ({
        ...data,
        warnings: data.warnings.map((warning) =>
          warning.id === id ? { ...warning, resolved: true } : warning,
        ),
      }));
      reload();
    } catch (error) {
      setActionError(toActionError(error));
    } finally {
      setWarningBusy(null);
    }
  }

  async function addItem(patch: ItemFieldPatch) {
    try {
      const { item } = await api.addListItem(listId, patch);
      patchData((data) => ({ ...data, items: [...data.items, item] }));
      reload();
      return null;
    } catch (error) {
      return toFieldFailure(error);
    }
  }

  async function confirm() {
    setConfirming(true);
    setConfirmError(null);
    setBlocked(null);
    try {
      const { version } = await api.confirmList(listId);
      router.push(`/lists/${listId}/versions/${version.number}`);
    } catch (error) {
      setConfirming(false);
      if (isApiError(error) && error.code === 'CONFIRMATION_BLOCKED') {
        setOnlyNeedsReview(false);
        setBlocked({
          message: apiBlockedMessage(error.extra.pendingCount),
          detail: error.extra as unknown as ConfirmationBlockedDetail,
        });
        return;
      }
      if (isApiError(error) && error.code === 'LIST_EMPTY') {
        setBlocked({ message: messageForCode('LIST_EMPTY'), detail: null });
        return;
      }
      setConfirmError({
        message: errorMessage(error),
        reference: referenceOf(error),
      });
    }
  }

  // ----------------------------------------------------------------- render
  if (resource.status === 'loading') return <PageLoading />;
  if (resource.status === 'error') {
    if (isApiError(resource.error) && resource.error.status === 404) {
      return <NotFoundView />;
    }
    return (
      <PageError message={errorMessage(resource.error)} onRetry={reload} />
    );
  }
  const detail = resource.data;
  const { list } = detail;
  if (list.status === 'CONFIRMED')
    return <PageLoading label="Abriendo la lista…" />;
  const reviewing = list.status === 'READY_FOR_REVIEW';
  const processing = isProcessing(detail);

  return (
    <div className="grid gap-5">
      <nav aria-label="Ruta">
        <Link href="/lists" className="text-sm underline underline-offset-4">
          ← Mis listas
        </Link>
      </nav>
      <ListHeader
        list={list}
        canRename
        downloading={downloading}
        onRename={rename}
        onDownload={openOriginal}
        onDelete={remove}
      />
      {actionError ? <ErrorAlert error={actionError} /> : null}
      <NoticesPanel notices={list.notices} />

      {processing ? (
        <ProcessingPanel list={list} refreshFailed={refreshFailed} />
      ) : null}

      {list.status === 'FAILED' ? (
        <>
          <FailedPanel
            failure={list.failure}
            busy={busy}
            onContinueManually={() => void continueManually()}
            onReprocess={() => void reprocess(false)}
            uploadAnotherHref="/lists"
          />
          {detail.items.length > 0 ? (
            <ItemList
              items={detail.items}
              summaryLabel={detail.summary.label}
              onlyNeedsReview={false}
              onToggleFilter={() => undefined}
              actions={null}
              editable={false}
              emptyMessage=""
            />
          ) : null}
        </>
      ) : null}

      {reviewing ? (
        <>
          {list.latestVersion !== null ? (
            <p className="text-sm" data-testid="draft-of-version">
              Este borrador parte de la versión {list.latestVersion}, que sigue
              intacta con sus resultados.{' '}
              <Link
                href={`/lists/${listId}/versions/${list.latestVersion}`}
                className="underline underline-offset-4"
              >
                Ver la versión {list.latestVersion}
              </Link>
            </p>
          ) : null}
          <WarningsPanel
            warnings={detail.warnings}
            busyId={warningBusy}
            onResolve={(warning) => void resolveWarning(warning.id)}
          />
          <ItemList
            items={detail.items}
            summaryLabel={detail.summary.label}
            onlyNeedsReview={onlyNeedsReview}
            onToggleFilter={setOnlyNeedsReview}
            actions={itemActions}
            editable={detail.editable}
            emptyMessage="La lista no tiene ítems. Agrega el primero con el formulario de abajo, o vuelve a procesar el archivo."
          />
          <AddItemForm onAdd={addItem} />
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void reprocess(false)}
            >
              Volver a procesar el archivo
            </Button>
            <span className="text-xs text-muted-foreground">
              Antes de reemplazar tus ítems te pediremos confirmación.
            </span>
          </div>
          <ConfirmPanel
            summaryLabel={detail.summary.label}
            pending={confirming}
            error={confirmError}
            blocked={blocked}
            onConfirm={() => void confirm()}
          />
        </>
      ) : null}
      <ReprocessDialog
        counts={reprocessCounts}
        pending={busy}
        onCancel={() => setReprocessCounts(null)}
        onConfirm={() => void reprocess(true)}
      />
    </div>
  );
}

function apiBlockedMessage(pendingCount: unknown): string {
  const n = typeof pendingCount === 'number' ? pendingCount : 0;
  if (n === 1) return 'Falta resolver 1 pendiente antes de confirmar la lista.';
  if (n > 1)
    return `Faltan resolver ${n} pendientes antes de confirmar la lista.`;
  return messageForCode('CONFIRMATION_BLOCKED');
}
