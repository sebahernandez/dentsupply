'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { useAuthenticatedUser } from '@/features/session/use-authenticated-user';
import { useFormAction } from '@/hooks/use-form-action';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import type {
  MySupplier,
  SupplierInvitation,
  SupplierMember,
  SupplierRole,
} from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import {
  ConnectShopifyForm,
  ConnectWooCommerceForm,
  ConnectionBanner,
  DisconnectedNotice,
  SourceList,
  connectionOutcome,
} from './integrations-views';
import { InvitationsView, InviteForm, MembersView } from './members-views';
import {
  OverviewView,
  SubscriptionRequiredNotice,
  SubscriptionView,
} from './overview-views';
import { PanelFrame } from './panel-frame';
import { abilitiesOf, isSubscriptionActive } from './permissions';
import { useMySupplier } from './supplier-provider';
import { REVOCATION_INSTRUCTIONS } from './labels';

function Loaded<T>({
  resource,
  reload,
  children,
}: {
  resource: ReturnType<typeof useResource<T>>['resource'];
  reload: () => void;
  children: (data: T) => React.ReactNode;
}) {
  if (resource.status === 'loading') return <PageLoading />;
  if (resource.status === 'error') {
    return (
      <PageError message={errorMessage(resource.error)} onRetry={reload} />
    );
  }
  return <>{children(resource.data)}</>;
}

// --- Overview ----------------------------------------------------------------

function OverviewBody({ supplier }: { supplier: MySupplier }) {
  const router = useRouter();
  const { reload: reloadSupplier } = useMySupplier();
  const load = useCallback(
    (signal: AbortSignal) => api.supplierOverview(supplier.id, { signal }),
    [supplier.id],
  );
  const { resource, reload } = useResource(load);
  const [leaveError, setLeaveError] = useState<string>();

  async function leave() {
    setLeaveError(undefined);
    try {
      await api.leaveSupplier(supplier.id);
      reloadSupplier();
      router.replace('/supplier');
    } catch (error) {
      setLeaveError(errorMessage(error));
    }
  }

  return (
    <Loaded resource={resource} reload={reload}>
      {(overview) => (
        <OverviewView
          overview={overview}
          leaveError={leaveError}
          onLeave={leave}
        />
      )}
    </Loaded>
  );
}

/** The supplier home: the full summary, or only the subscription status. */
export function SupplierHome({ supplier }: { supplier: MySupplier }) {
  return isSubscriptionActive(supplier.subscription) ? (
    <OverviewBody supplier={supplier} />
  ) : (
    <SubscriptionRequiredNotice
      subscription={supplier.subscription}
      role={supplier.role}
    />
  );
}

// --- Subscription ----------------------------------------------------------------

export function SubscriptionContainer() {
  return (
    <PanelFrame title="Suscripción">
      {(supplier) => <SubscriptionBody supplier={supplier} />}
    </PanelFrame>
  );
}

function SubscriptionBody({ supplier }: { supplier: MySupplier }) {
  const load = useCallback(
    (signal: AbortSignal) => api.supplierSubscription(supplier.id, { signal }),
    [supplier.id],
  );
  const { resource, reload } = useResource(load);
  return (
    <Loaded resource={resource} reload={reload}>
      {(data) => (
        <SubscriptionView
          subscription={data.subscription}
          periods={data.periods}
        />
      )}
    </Loaded>
  );
}

// --- Integrations -------------------------------------------------------------------

export function IntegrationsContainer() {
  return (
    <PanelFrame title="Integraciones">
      {(supplier) => <IntegrationsBody supplier={supplier} />}
    </PanelFrame>
  );
}

function IntegrationsBody({ supplier }: { supplier: MySupplier }) {
  const abilities = abilitiesOf(supplier.role);
  const active = isSubscriptionActive(supplier.subscription);
  const params = useSearchParams();
  const outcome = useMemo(() => connectionOutcome(params), [params]);

  // Without a subscription the full list is gated: only what holds
  // credentials can be listed, and only to those who may disconnect it.
  const canList = active || abilities.disconnectIntegrations;
  const load = useCallback(
    async (signal: AbortSignal) => {
      if (!canList) return { sources: [], integrations: {} };
      if (!active) {
        const connected = await api.connectedIntegrations(supplier.id, {
          signal,
        });
        return { sources: connected.sources, integrations: {} };
      }
      const [list, health] = await Promise.all([
        api.supplierSources(supplier.id, { signal }),
        api.supplierIntegrations(supplier.id, { signal }),
      ]);
      return {
        sources: list.sources,
        integrations: Object.fromEntries(
          health.integrations.map((integration) => [
            integration.id,
            integration,
          ]),
        ),
      };
    },
    [supplier.id, active, canList],
  );
  const { resource, reload } = useResource(load);
  const [disconnected, setDisconnected] = useState<string>();
  const [disconnectError, setDisconnectError] = useState<string>();

  const shopify = useFormAction(
    useCallback(
      async (shop: string) => {
        const started = await api.connectShopify(supplier.id, shop);
        window.location.assign(started.authorizationUrl);
      },
      [supplier.id],
    ),
  );
  const woo = useFormAction(
    useCallback(
      async (storeUrl: string) => {
        const started = await api.connectWooCommerce(supplier.id, storeUrl);
        window.location.assign(started.authorizationUrl);
      },
      [supplier.id],
    ),
  );

  async function disconnect(
    sourceId: string,
    kind: keyof typeof REVOCATION_INSTRUCTIONS,
  ) {
    setDisconnectError(undefined);
    try {
      const result = await api.disconnectSource(supplier.id, sourceId);
      setDisconnected(
        result.revocation.instructions || REVOCATION_INSTRUCTIONS[kind],
      );
      reload();
    } catch (error) {
      setDisconnectError(errorMessage(error));
    }
  }

  return (
    <div className="grid gap-6">
      <ConnectionBanner outcome={outcome} />
      {!active ? (
        <SubscriptionRequiredNotice
          subscription={supplier.subscription}
          role={supplier.role}
        />
      ) : null}
      {disconnected ? <DisconnectedNotice instructions={disconnected} /> : null}
      {disconnectError ? <PageError message={disconnectError} /> : null}
      {canList ? (
        <Loaded resource={resource} reload={reload}>
          {({ sources, integrations }) => (
            <SourceList
              sources={sources}
              integrations={integrations}
              canDisconnect={abilities.disconnectIntegrations}
              onDisconnect={(sourceId) =>
                disconnect(
                  sourceId,
                  sources.find((source) => source.id === sourceId)?.kind ??
                    'FILE_IMPORT',
                )
              }
            />
          )}
        </Loaded>
      ) : null}
      {active && abilities.connectIntegrations ? (
        <>
          <ConnectShopifyForm
            state={shopify}
            onSubmit={(shop) => void shopify.run(shop)}
          />
          <ConnectWooCommerceForm
            state={woo}
            onSubmit={(url) => void woo.run(url)}
          />
        </>
      ) : null}
      {active && !abilities.connectIntegrations ? (
        <p className="text-sm text-muted-foreground" data-testid="read-only">
          Tu rol permite consultar las integraciones, pero no conectarlas ni
          desconectarlas.
        </p>
      ) : null}
    </div>
  );
}

// --- Members ---------------------------------------------------------------------------

export function MembersContainer() {
  return (
    <PanelFrame title="Miembros">
      {(supplier) =>
        !abilitiesOf(supplier.role).manageMembers ? (
          <PageError message="Tu rol no permite gestionar miembros." />
        ) : !isSubscriptionActive(supplier.subscription) ? (
          <SubscriptionRequiredNotice
            subscription={supplier.subscription}
            role={supplier.role}
          />
        ) : (
          <MembersBody supplier={supplier} />
        )
      }
    </PanelFrame>
  );
}

function MembersBody({ supplier }: { supplier: MySupplier }) {
  const user = useAuthenticatedUser();
  const load = useCallback(
    (signal: AbortSignal) => api.supplierMembers(supplier.id, { signal }),
    [supplier.id],
  );
  const { resource, reload } = useResource(load);
  const [error, setError] = useState<string>();

  async function attempt(work: () => Promise<unknown>) {
    setError(undefined);
    try {
      await work();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      reload();
    }
  }

  return (
    <Loaded resource={resource} reload={reload}>
      {({ members }) => (
        <MembersView
          members={members}
          selfEmail={user.email}
          error={error}
          onChangeRole={(member: SupplierMember, role: SupplierRole) =>
            void attempt(() =>
              api.changeSupplierMemberRole(supplier.id, member.id, role),
            )
          }
          onRemove={(member) =>
            attempt(() => api.removeSupplierMember(supplier.id, member.id))
          }
        />
      )}
    </Loaded>
  );
}

// --- Invitations -----------------------------------------------------------------------

export function InvitationsContainer() {
  return (
    <PanelFrame title="Invitaciones">
      {(supplier) =>
        !abilitiesOf(supplier.role).manageInvitations ? (
          <PageError message="Tu rol no permite gestionar invitaciones." />
        ) : !isSubscriptionActive(supplier.subscription) ? (
          <SubscriptionRequiredNotice
            subscription={supplier.subscription}
            role={supplier.role}
          />
        ) : (
          <InvitationsBody supplier={supplier} />
        )
      }
    </PanelFrame>
  );
}

function InvitationsBody({ supplier }: { supplier: MySupplier }) {
  const load = useCallback(
    (signal: AbortSignal) => api.supplierInvitations(supplier.id, { signal }),
    [supplier.id],
  );
  const { resource, reload } = useResource(load);
  const [status, setStatus] = useState<string>();
  const [error, setError] = useState<string>();

  const invite = useFormAction(
    useCallback(
      (values: { email: string; role: SupplierRole }) =>
        api.inviteToSupplier(supplier.id, values),
      [supplier.id],
    ),
  );

  async function submit(values: { email: string; role: SupplierRole }) {
    setStatus(undefined);
    if (await invite.run(values)) {
      setStatus(
        'Si la dirección puede unirse, recibirá un enlace de invitación.',
      );
      reload();
    }
  }

  async function attempt(work: () => Promise<unknown>, done?: string) {
    setError(undefined);
    setStatus(undefined);
    try {
      await work();
      if (done) setStatus(done);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      reload();
    }
  }

  return (
    <div className="grid gap-6">
      <InviteForm
        pending={invite.pending}
        formError={invite.formError}
        fieldErrors={invite.fieldErrors}
        status={status}
        onSubmit={(values) => void submit(values)}
      />
      <Loaded resource={resource} reload={reload}>
        {({ invitations }) => (
          <InvitationsView
            invitations={invitations}
            error={error}
            onResend={(invitation: SupplierInvitation) =>
              void attempt(
                () => api.resendSupplierInvitation(supplier.id, invitation.id),
                'Reenviamos la invitación con un enlace nuevo.',
              )
            }
            onRevoke={(invitation) =>
              attempt(() =>
                api.revokeSupplierInvitation(supplier.id, invitation.id),
              )
            }
          />
        )}
      </Loaded>
    </div>
  );
}
