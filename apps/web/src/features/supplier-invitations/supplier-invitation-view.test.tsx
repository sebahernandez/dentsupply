import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  SupplierInvitationView,
  type SupplierViewerState,
} from './supplier-invitation-view';

function setup(viewer: SupplierViewerState) {
  const handlers = {
    onAccept: vi.fn(),
    onReject: vi.fn(),
    onSignOut: vi.fn(),
  };
  render(
    <SupplierInvitationView
      supplierName="Dental Insumos SpA"
      role="MANAGER"
      viewer={viewer}
      pending={false}
      {...handlers}
    />,
  );
  return handlers;
}

describe('SupplierInvitationView', () => {
  it('names the supplier and the role', () => {
    setup({ kind: 'ready', email: 'm@example.test' });
    expect(screen.getByText('Dental Insumos SpA')).toBeInTheDocument();
    expect(screen.getByText('gestor')).toBeInTheDocument();
  });

  it('lets a supplier account accept or reject', async () => {
    const user = userEvent.setup();
    const handlers = setup({ kind: 'ready', email: 'm@example.test' });
    await user.click(
      screen.getByRole('button', { name: 'Aceptar invitación' }),
    );
    await user.click(screen.getByRole('button', { name: 'Rechazar' }));
    expect(handlers.onAccept).toHaveBeenCalledOnce();
    expect(handlers.onReject).toHaveBeenCalledOnce();
  });

  it('offers sign in and sign up to an anonymous visitor', () => {
    setup({
      kind: 'anonymous',
      signInHref: '/sign-in?x',
      signUpHref: '/sign-up?x',
    });
    expect(
      screen.getByRole('link', { name: 'Iniciar sesión' }),
    ).toHaveAttribute('href', '/sign-in?x');
    expect(
      screen.queryByRole('button', { name: 'Aceptar invitación' }),
    ).not.toBeInTheDocument();
  });

  it('tells a professional account that only supplier accounts can join', () => {
    setup({ kind: 'professional' });
    expect(
      screen.getByText(/Solo las cuentas de proveedor pueden unirse/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Aceptar invitación' }),
    ).not.toBeInTheDocument();
  });
});
