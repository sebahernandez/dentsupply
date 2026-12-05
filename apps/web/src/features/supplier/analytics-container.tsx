'use client';

import { useCallback } from 'react';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/errors/messages';
import { AnalyticsView } from './analytics-views';
import { SubscriptionRequiredNotice } from './overview-views';
import { PanelFrame } from './panel-frame';
import { isSubscriptionActive } from './permissions';

/** HU-055: aggregated analytics, readable by every role with a subscription. */
export function AnalyticsContainer() {
  return (
    <PanelFrame title="Analítica agregada" wide>
      {(supplier) =>
        isSubscriptionActive(supplier.subscription) ? (
          <AnalyticsBody supplierId={supplier.id} />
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

function AnalyticsBody({ supplierId }: { supplierId: string }) {
  const load = useCallback(
    (signal: AbortSignal) => api.supplierAnalytics(supplierId, { signal }),
    [supplierId],
  );
  const { resource, reload } = useResource(load);
  if (resource.status === 'loading') return <PageLoading />;
  if (resource.status === 'error') {
    return (
      <PageError message={errorMessage(resource.error)} onRetry={reload} />
    );
  }
  return <AnalyticsView data={resource.data} />;
}
