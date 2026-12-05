'use client';

import { useCallback, useState } from 'react';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { useResource } from '@/hooks/use-resource';
import { isApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { MySupplier } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { formatDateTime } from '@/lib/format';
import { DisconnectedNotice } from './integrations-views';
import { IntegrationDetailView } from './integration-detail-views';
import {
  describeSyncOutcome,
  describeSyncRateLimit,
} from './integration-health';
import { REVOCATION_INSTRUCTIONS } from './labels';
import { SubscriptionRequiredNotice } from './overview-views';
import { PanelFrame } from './panel-frame';
import { abilitiesOf, isSubscriptionActive } from './permissions';

/** HU-054: detail of one private integration and its actions. */
export function IntegrationDetailContainer({ sourceId }: { sourceId: string }) {
  return (
    <PanelFrame title="Integración">
      {(supplier) =>
        isSubscriptionActive(supplier.subscription) ? (
          <DetailBody supplier={supplier} sourceId={sourceId} />
        ) : (
          <SubscriptionRequiredNotice
            subscription={supplier.subscription}
            role={supplier.role}
          />
        )
      }
    </PanelFrame>
  );
}

function DetailBody({
  supplier,
  sourceId,
}: {
  supplier: MySupplier;
  sourceId: string;
}) {
  const abilities = abilitiesOf(supplier.role);
  const load = useCallback(
    (signal: AbortSignal) =>
      api.supplierIntegration(supplier.id, sourceId, { signal }),
    [supplier.id, sourceId],
  );
  const { resource, reload } = useResource(load);
  const [pending, setPending] = useState<'reconnect' | 'sync' | null>(null);
  const [notice, setNotice] = useState<string>();
  const [error, setError] = useState<string>();
  const [disconnected, setDisconnected] = useState<string>();

  async function reconnect() {
    setPending('reconnect');
    setError(undefined);
    setNotice(undefined);
    try {
      const started = await api.reconnectIntegration(supplier.id, sourceId);
      window.location.assign(started.authorizationUrl);
    } catch (failure) {
      setError(errorMessage(failure));
      setPending(null);
    }
  }

  async function syncNow() {
    setPending('sync');
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await api.syncIntegrationNow(supplier.id, sourceId);
      setNotice(describeSyncOutcome(result, formatDateTime));
      reload();
    } catch (failure) {
      setError(
        isApiError(failure) && failure.code === 'SYNC_RATE_LIMITED'
          ? describeSyncRateLimit(failure.extra.allowedAt, formatDateTime)
          : errorMessage(failure),
      );
    } finally {
      setPending(null);
    }
  }

  async function disconnect(platform: keyof typeof REVOCATION_INSTRUCTIONS) {
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await api.disconnectSource(supplier.id, sourceId);
      setDisconnected(
        result.revocation.instructions || REVOCATION_INSTRUCTIONS[platform],
      );
      reload();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  if (resource.status === 'loading') return <PageLoading />;
  if (resource.status === 'error') {
    return (
      <PageError message={errorMessage(resource.error)} onRetry={reload} />
    );
  }
  const integration = resource.data;
  return (
    <div className="grid gap-6">
      {disconnected ? <DisconnectedNotice instructions={disconnected} /> : null}
      <IntegrationDetailView
        integration={integration}
        abilities={abilities}
        pending={pending}
        notice={notice}
        error={error}
        onReconnect={() => void reconnect()}
        onSync={() => void syncNow()}
        onDisconnect={() => disconnect(integration.platform)}
      />
    </div>
  );
}
