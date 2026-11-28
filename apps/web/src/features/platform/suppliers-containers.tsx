'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { SectionCard } from '@/components/layout/section-card';
import { useFormAction } from '@/hooks/use-form-action';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import { describeSubscription } from '@/features/supplier/supplier-views';
import { errorMessage } from '@/lib/errors/messages';
import {
  PeriodForm,
  PeriodsTable,
  ShopifyAppSection,
  SubscriptionStateBadge,
  SuppliersTable,
  SupplierSourcesList,
  type PeriodValues,
} from './suppliers-views';

export function SuppliersContainer() {
  const load = useCallback(
    (signal: AbortSignal) => api.staffSuppliers({ signal }),
    [],
  );
  const { resource, reload } = useResource(load);
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <h1 className="font-heading text-2xl font-semibold">Proveedores</h1>
      {resource.status === 'loading' ? <PageLoading /> : null}
      {resource.status === 'error' ? (
        <PageError message={errorMessage(resource.error)} onRetry={reload} />
      ) : null}
      {resource.status === 'ready' ? (
        <SuppliersTable suppliers={resource.data.suppliers} />
      ) : null}
    </div>
  );
}

export function SupplierDetailContainer({
  supplierId,
}: {
  supplierId: string;
}) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [suppliers, history, app, sources] = await Promise.all([
        api.staffSuppliers({ signal }),
        api.staffSubscription(supplierId, { signal }),
        api.shopifyAppStatus(supplierId, { signal }),
        api.staffSources(supplierId, { signal }),
      ]);
      const supplier = suppliers.suppliers.find((s) => s.id === supplierId);
      return { supplier, history, app: app.app, sources: sources.sources };
    },
    [supplierId],
  );
  const { resource, reload } = useResource(load);
  const [periodStatus, setPeriodStatus] = useState<string>();
  const [appSaved, setAppSaved] = useState<string>();

  const period = useFormAction(
    useCallback(
      (values: PeriodValues) =>
        api.registerSubscriptionPeriod(supplierId, values),
      [supplierId],
    ),
  );
  const shopify = useFormAction(
    useCallback(
      (values: { clientId: string; clientSecret: string }) =>
        api.saveShopifyApp(supplierId, values),
      [supplierId],
    ),
  );

  if (resource.status === 'loading') return <PageLoading />;
  if (resource.status === 'error') {
    return (
      <PageError message={errorMessage(resource.error)} onRetry={reload} />
    );
  }
  const { supplier, history, app, sources } = resource.data;

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <div className="grid gap-1">
        <Link
          href="/platform/suppliers"
          className="text-sm text-muted-foreground underline underline-offset-4"
        >
          Volver a proveedores
        </Link>
        <h1 className="font-heading text-2xl font-semibold">
          {supplier?.name ?? 'Proveedor'}
        </h1>
      </div>
      <SectionCard
        title="Suscripción"
        action={<SubscriptionStateBadge subscription={history.subscription} />}
        description="Los períodos se registran a mano, en hora de Santiago, sin superposición."
      >
        <p className="text-sm" data-testid="staff-subscription-state">
          {describeSubscription(history.subscription)}
        </p>
        <PeriodsTable periods={history.periods} />
        <PeriodForm
          pending={period.pending}
          formError={period.formError}
          fieldErrors={period.fieldErrors}
          status={periodStatus}
          onSubmit={async (values) => {
            setPeriodStatus(undefined);
            if (await period.run(values)) {
              setPeriodStatus('Período registrado.');
              reload();
              return true;
            }
            return false;
          }}
        />
      </SectionCard>
      <ShopifyAppSection
        status={app}
        pending={shopify.pending}
        formError={shopify.formError}
        fieldErrors={shopify.fieldErrors}
        saved={appSaved}
        onSubmit={async (values) => {
          setAppSaved(undefined);
          if (await shopify.run(values)) {
            setAppSaved(
              'Credenciales guardadas. El secreto no se vuelve a mostrar.',
            );
            reload();
            return true;
          }
          return false;
        }}
      />
      <SupplierSourcesList sources={sources} />
    </div>
  );
}
