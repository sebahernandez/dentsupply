'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { NotFoundView } from '@/components/layout/not-found-view';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { usePolledResource } from '@/hooks/use-polled-resource';
import { useResource } from '@/hooks/use-resource';
import { ComparePanel } from '@/features/comparison/compare-panel';
import type { ComparisonControls } from '@/features/comparison/controls';
import { useSession } from '@/features/session/session-provider';
import { isApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { ListVersionView } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { formatDateTime } from '@/lib/format';
import { ErrorAlert } from './error-alert';
import { toActionError, type ActionError } from './errors';
import {
  SearchStatusBanner,
  VersionItems,
  VersionsNav,
  isSearchRunning,
} from './version-view';

const shouldPoll = (data: { version: ListVersionView }) =>
  isSearchRunning(data.version);

/**
 * A confirmed version of a list (HU-021, HU-022), read only. Its offer search
 * runs in the background, so the screen asks again while it is PENDING or
 * RUNNING. Nothing here sends or requests a quote.
 */
export function VersionContainer({
  listId,
  number,
}: {
  listId: string;
  number: number;
}) {
  const router = useRouter();
  const { session } = useSession();
  const loadVersion = useCallback(
    (signal: AbortSignal) => api.listVersion(listId, number, { signal }),
    [listId, number],
  );
  const { resource, refreshFailed, reload, setData } = usePolledResource(
    loadVersion,
    shouldPoll,
  );
  const loadContext = useCallback(
    (signal: AbortSignal) =>
      Promise.all([
        api.list(listId, { signal }),
        api.listVersions(listId, { signal }),
      ]),
    [listId],
  );
  const { resource: context } = useResource(loadContext);
  // Approvals and variant choices of the version (HU-046).
  const loadControls = useCallback(
    (signal: AbortSignal) =>
      Promise.all([
        api.offerApprovals(listId, number, { signal }),
        api.variantChoices(listId, number, { signal }),
      ]),
    [listId, number],
  );
  const { resource: controlsData, reload: reloadControls } =
    useResource(loadControls);
  const searchKey =
    resource.status === 'ready'
      ? `${resource.data.version.searchStatus}:${resource.data.version.searchedAt}`
      : null;
  const lastSearchKey = useRef(searchKey);
  useEffect(() => {
    // A finished refresh can change which offers exist: ask again.
    if (searchKey !== lastSearchKey.current) {
      lastSearchKey.current = searchKey;
      reloadControls();
    }
  }, [searchKey, reloadControls]);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<ActionError | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<ActionError | null>(null);

  // See ListDetailContainer: a hidden, kept route must not come back busy.
  useEffect(
    () => () => {
      setCreating(false);
      setRefreshing(false);
      setCreateError(null);
      setRefreshError(null);
    },
    [],
  );

  async function refresh() {
    setRefreshing(true);
    setRefreshError(null);
    try {
      setData(await api.refreshListResults(listId, number));
    } catch (error) {
      if (isApiError(error) && error.code === 'SEARCH_IN_PROGRESS') reload();
      setRefreshError(toActionError(error));
    } finally {
      setRefreshing(false);
    }
  }

  async function newVersion() {
    setCreating(true);
    setCreateError(null);
    try {
      // Created, or the draft that already exists: either way, go to it.
      await api.newListVersion(listId);
      router.push(`/lists/${listId}`);
    } catch (error) {
      setCreateError(toActionError(error));
      setCreating(false);
    }
  }

  if (resource.status === 'loading' || context.status === 'loading') {
    return <PageLoading />;
  }
  for (const failed of [resource, context]) {
    if (failed.status !== 'error') continue;
    if (isApiError(failed.error) && failed.error.status === 404) {
      return <NotFoundView />;
    }
    return <PageError message={errorMessage(failed.error)} onRetry={reload} />;
  }
  if (resource.status !== 'ready' || context.status !== 'ready') return null;

  const { version } = resource.data;
  const [detail, versions] = context.data;
  const list = detail.list;
  const controls: ComparisonControls | undefined =
    controlsData.status === 'ready' && !isSearchRunning(version)
      ? {
          approvals: controlsData.data[0].approvals,
          variantItems: controlsData.data[1].items,
          approve: async (itemId, publicationId, confirm) => {
            await api.approveOffer(
              listId,
              number,
              itemId,
              publicationId,
              confirm,
            );
            reloadControls();
          },
          revoke: async (itemId, publicationId) => {
            await api.revokeApproval(listId, number, itemId, publicationId);
            reloadControls();
          },
          chooseVariants: async (itemId, variantIds) => {
            await api.chooseVariants(listId, number, itemId, variantIds);
            reloadControls();
          },
          clearVariants: async (itemId) => {
            await api.clearVariantChoices(listId, number, itemId);
            reloadControls();
          },
        }
      : undefined;
  const canReport =
    session.status === 'authenticated' &&
    session.user.profileComplete &&
    session.user.accountType === 'PROFESSIONAL';

  return (
    <div className="grid gap-5">
      <nav aria-label="Ruta">
        <Link href="/lists" className="text-sm underline underline-offset-4">
          ← Mis listas
        </Link>
      </nav>
      <header className="grid gap-2">
        <h1 className="font-heading text-2xl font-semibold break-words">
          {list.name}
        </h1>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge variant="secondary" data-testid="version-number">
            Versión {version.number}
          </Badge>
          <span>
            Confirmada el {formatDateTime(version.confirmedAt)} ·{' '}
            {version.itemCount} {version.itemCount === 1 ? 'ítem' : 'ítems'}
          </span>
        </div>
        <p
          className="text-sm text-muted-foreground"
          data-testid="read-only-note"
        >
          Esta versión es de solo lectura. Para cambiar la lista, crea una nueva
          versión: esta seguirá intacta con sus resultados.
        </p>
        <div className="flex flex-wrap gap-2">
          {list.status === 'CONFIRMED' ? (
            <Button
              variant="outline"
              size="sm"
              disabled={creating}
              onClick={() => void newVersion()}
            >
              {creating ? 'Creando…' : 'Crear nueva versión'}
            </Button>
          ) : (
            <Link
              href={`/lists/${listId}`}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              Ir al borrador
            </Link>
          )}
        </div>
        {createError ? <ErrorAlert error={createError} /> : null}
      </header>
      <VersionsNav
        listId={listId}
        versions={versions.versions}
        current={version.number}
      />
      <SearchStatusBanner
        version={version}
        refreshFailed={refreshFailed}
        refreshing={refreshing}
        error={refreshError}
        onRefresh={() => void refresh()}
      />
      <ComparePanel
        listId={listId}
        number={version.number}
        searchStatus={version.searchStatus}
      />
      <VersionItems
        items={version.items}
        canReport={canReport}
        controls={controls}
      />
    </div>
  );
}
