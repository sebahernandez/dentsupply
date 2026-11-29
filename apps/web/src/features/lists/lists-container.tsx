'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import type { MyListRow } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { ErrorAlert } from './error-alert';
import { toActionError, toFieldFailure, type ActionError } from './errors';
import { ListsView } from './lists-view';
import { UploadForm } from './upload-form';

/**
 * "Mis listas" (HU-022) with the upload form (HU-016). A successful upload
 * goes straight to the list, which shows its processing status (HU-017).
 */
export function ListsContainer() {
  const router = useRouter();
  const load = useCallback(
    (signal: AbortSignal) => api.myLists({ signal }),
    [],
  );
  const { resource, reload } = useResource(load);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<ActionError | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<ActionError | null>(null);

  // A hidden, kept route must not come back "uploading" (see ListDetailContainer).
  useEffect(
    () => () => {
      setUploading(false);
      setUploadError(null);
      setFieldErrors({});
      setDeleteError(null);
    },
    [],
  );

  async function upload(run: () => Promise<{ list: { id: string } }>) {
    setUploading(true);
    setUploadError(null);
    setFieldErrors({});
    try {
      const { list } = await run();
      router.push(`/lists/${list.id}`);
    } catch (error) {
      const failure = toFieldFailure(error);
      setFieldErrors(failure.fields);
      setUploadError(failure.form);
      setUploading(false);
    }
  }

  async function remove(list: MyListRow) {
    setDeletingId(list.id);
    setDeleteError(null);
    try {
      await api.deleteList(list.id);
      reload();
    } catch (error) {
      setDeleteError(toActionError(error));
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="grid gap-5">
      <h1 className="font-heading text-2xl font-semibold">Mis listas</h1>
      <p className="text-sm text-muted-foreground">
        Tus listas de productos son privadas: nadie más las ve, ni siquiera el
        administrador de tu clínica.
      </p>
      <UploadForm
        pending={uploading}
        error={uploadError}
        fieldErrors={fieldErrors}
        onUploadFile={(file, name) =>
          upload(() => api.uploadListFile(file, name || undefined))
        }
        onUploadText={(text, name) =>
          upload(() => api.uploadListText(text, name || undefined))
        }
      />
      {deleteError ? (
        <ErrorAlert title="No pudimos eliminar la lista" error={deleteError} />
      ) : null}
      {resource.status === 'loading' ? <PageLoading /> : null}
      {resource.status === 'error' ? (
        <PageError message={errorMessage(resource.error)} onRetry={reload} />
      ) : null}
      {resource.status === 'ready' ? (
        <ListsView
          lists={resource.data.lists}
          deletingId={deletingId}
          onDelete={remove}
        />
      ) : null}
    </div>
  );
}
