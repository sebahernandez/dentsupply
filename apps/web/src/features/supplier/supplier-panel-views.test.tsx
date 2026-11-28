import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type {
  SupplierInvitation,
  SupplierMember,
  SupplierSource,
} from '@/lib/api/types';
import {
  ConnectShopifyForm,
  ConnectWooCommerceForm,
  ConnectionBanner,
  SourceList,
} from './integrations-views';
import { InvitationsView, MembersView } from './members-views';
import { SubscriptionRequiredNotice } from './overview-views';

const source = (over: Partial<SupplierSource> = {}): SupplierSource => ({
  id: 's1',
  name: 'Tienda Shopify',
  kind: 'SHOPIFY',
  status: 'ACTIVE',
  isPrivateIntegration: true,
  domain: 'tienda.myshopify.com',
  lastSync: {
    status: 'COMPLETED',
    finishedAt: '2026-12-01T10:00:00.000Z',
    stopReason: null,
    errorCode: null,
  },
  ...over,
});

describe('SourceList (role-aware)', () => {
  it('offers disconnect only when the role may, and only for a connected private integration', () => {
    const { rerender } = render(
      <SourceList
        sources={[
          source(),
          source({ id: 's2', name: 'Revocada', status: 'REVOKED' }),
        ]}
        canDisconnect
        onDisconnect={vi.fn()}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Desconectar Tienda Shopify' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Desconectar Revocada' }),
    ).not.toBeInTheDocument();
    rerender(
      <SourceList
        sources={[source()]}
        canDisconnect={false}
        onDisconnect={vi.fn()}
      />,
    );
    expect(
      screen.queryByRole('button', { name: /Desconectar/ }),
    ).not.toBeInTheDocument();
  });

  it('shows the status, the last synchronization and why a run stopped, in plain Spanish', () => {
    render(
      <SourceList
        sources={[
          source({
            kind: 'PUBLIC',
            isPrivateIntegration: false,
            status: 'PAUSED',
            lastSync: {
              status: 'PARTIAL',
              finishedAt: '2026-12-01T10:00:00.000Z',
              stopReason: 'ACCESS_CHALLENGE',
              errorCode: null,
            },
          }),
        ]}
        canDisconnect
        onDisconnect={vi.fn()}
      />,
    );
    const item = screen.getByTestId('source');
    expect(within(item).getByText('En pausa')).toBeInTheDocument();
    expect(item).toHaveTextContent(/Última sincronización: parcial/);
    expect(item).toHaveTextContent(/anti-robots/);
    // A public source has no credentials to delete.
    expect(within(item).queryByRole('button')).not.toBeInTheDocument();
  });

  it('asks for confirmation and tells how to revoke the access in the store', async () => {
    const user = userEvent.setup();
    const onDisconnect = vi.fn().mockResolvedValue(undefined);
    render(
      <SourceList
        sources={[source()]}
        canDisconnect
        onDisconnect={onDisconnect}
      />,
    );
    await user.click(
      screen.getByRole('button', { name: 'Desconectar Tienda Shopify' }),
    );
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(/desinstala la aplicación de DentSupply/);
    expect(onDisconnect).not.toHaveBeenCalled();
    await user.click(
      within(dialog).getByRole('button', { name: 'Sí, desconectar' }),
    );
    expect(onDisconnect).toHaveBeenCalledWith('s1');
  });

  it('WooCommerce instructions point to Ajustes → Avanzado → API REST', async () => {
    const user = userEvent.setup();
    render(
      <SourceList
        sources={[source({ kind: 'WOOCOMMERCE', name: 'Tienda Woo' })]}
        canDisconnect
        onDisconnect={vi.fn()}
      />,
    );
    await user.click(
      screen.getByRole('button', { name: 'Desconectar Tienda Woo' }),
    );
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'Ajustes → Avanzado → API REST',
    );
  });
});

describe('connect forms and banners', () => {
  it('Shopify: sends the domain typed', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <ConnectShopifyForm
        state={{ pending: false, fieldErrors: {} }}
        onSubmit={onSubmit}
      />,
    );
    await user.type(
      screen.getByLabelText('Dominio de tu tienda Shopify'),
      'mitienda.myshopify.com',
    );
    await user.click(screen.getByRole('button', { name: 'Conectar Shopify' }));
    expect(onSubmit).toHaveBeenCalledWith('mitienda.myshopify.com');
  });

  it('WooCommerce: says it is read-only and shows the API error', () => {
    render(
      <ConnectWooCommerceForm
        state={{
          pending: false,
          fieldErrors: {},
          formError: 'La dirección de tu tienda no es válida.',
        }}
        onSubmit={vi.fn()}
      />,
    );
    expect(screen.getByText(/Solo lectura/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('no es válida');
  });

  it('banners: success and failure', () => {
    const { rerender } = render(
      <ConnectionBanner outcome={{ kind: 'SHOPIFY', connected: true }} />,
    );
    expect(screen.getByText(/Shopify conectada/)).toBeInTheDocument();
    rerender(
      <ConnectionBanner
        outcome={{
          kind: 'WOOCOMMERCE',
          connected: false,
          message: 'Se denegó.',
        }}
      />,
    );
    expect(screen.getByTestId('connection-error')).toHaveTextContent(
      'No pudimos conectar WooCommerce. Se denegó.',
    );
  });
});

describe('SubscriptionRequiredNotice (HU-040)', () => {
  const none = { state: 'NONE', validUntil: null, startsAt: null } as const;
  it('shows only the status, and the way to disconnect for OWNER and MANAGER', () => {
    const { rerender } = render(
      <SubscriptionRequiredNotice subscription={none} role="MANAGER" />,
    );
    expect(screen.getByTestId('subscription-state')).toHaveTextContent(
      /Sin suscripción vigente/,
    );
    expect(
      screen.getByRole('link', { name: 'desconectar tus integraciones' }),
    ).toHaveAttribute('href', '/supplier/integrations');
    rerender(<SubscriptionRequiredNotice subscription={none} role="VIEWER" />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('MembersView and InvitationsView', () => {
  const members: SupplierMember[] = [
    {
      id: 'm1',
      name: 'Dueña',
      email: 'duena@example.test',
      role: 'OWNER',
      joinedAt: '2026-11-01T00:00:00.000Z',
    },
    {
      id: 'm2',
      name: 'Gestora',
      email: 'gestora@example.test',
      role: 'MANAGER',
      joinedAt: '2026-11-02T00:00:00.000Z',
    },
  ];
  it('changes a role and shows the last-owner error', async () => {
    const user = userEvent.setup();
    const onChangeRole = vi.fn();
    render(
      <MembersView
        members={members}
        selfEmail="duena@example.test"
        error="El proveedor debe conservar al menos un propietario (OWNER)."
        onChangeRole={onChangeRole}
        onRemove={vi.fn()}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'al menos un propietario',
    );
    expect(screen.getByText('Tú')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Rol de Gestora'), 'VIEWER');
    expect(onChangeRole).toHaveBeenCalledWith(members[1], 'VIEWER');
  });

  it('shows invitation statuses and only offers actions on open ones', () => {
    const base = {
      role: 'VIEWER',
      expiresAt: '2026-12-10T00:00:00.000Z',
      createdAt: '2026-12-03T00:00:00.000Z',
    } as const;
    const invitations: SupplierInvitation[] = [
      { ...base, id: 'i1', email: 'a@example.test', status: 'PENDING' },
      { ...base, id: 'i2', email: 'b@example.test', status: 'EXPIRED' },
      { ...base, id: 'i3', email: 'c@example.test', status: 'ACCEPTED' },
      { ...base, id: 'i4', email: 'd@example.test', status: 'REVOKED' },
      { ...base, id: 'i5', email: 'e@example.test', status: 'REJECTED' },
    ];
    render(
      <InvitationsView
        invitations={invitations}
        onResend={vi.fn()}
        onRevoke={vi.fn()}
      />,
    );
    const rows = screen.getAllByTestId('invitation-row');
    expect(rows.map((row) => row.querySelectorAll('button').length)).toEqual([
      2, 1, 0, 0, 0,
    ]);
    for (const label of [
      'Pendiente',
      'Vencida',
      'Aceptada',
      'Revocada',
      'Rechazada',
    ]) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });
});
