import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { InvitationView, type InvitationViewProps } from './invitation-view';

function setup(viewer: InvitationViewProps['viewer'], error?: string) {
  const handlers = { onAccept: vi.fn(), onReject: vi.fn(), onSignOut: vi.fn() };
  render(
    <InvitationView
      clinicName="Clínica Sonrisa"
      role="MEMBER"
      viewer={viewer}
      pending={false}
      error={error}
      {...handlers}
    />,
  );
  return handlers;
}

describe('InvitationView', () => {
  it('names the clinic and the role', () => {
    setup({
      kind: 'anonymous',
      signInHref: '/sign-in',
      signUpHref: '/sign-up',
    });
    expect(screen.getByText('Clínica Sonrisa')).toBeInTheDocument();
    expect(screen.getByText('miembro')).toBeInTheDocument();
  });

  it('sends anonymous visitors to sign in or sign up and back to the invitation', () => {
    setup({
      kind: 'anonymous',
      signInHref: '/sign-in?next=%2Faccept-invitation%3Ftoken%3Dabc',
      signUpHref: '/sign-up?next=%2Faccept-invitation%3Ftoken%3Dabc',
    });
    expect(
      screen.getByRole('link', { name: 'Iniciar sesión' }),
    ).toHaveAttribute(
      'href',
      '/sign-in?next=%2Faccept-invitation%3Ftoken%3Dabc',
    );
    expect(
      screen.getByRole('link', { name: 'Crear cuenta' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Aceptar invitación' }),
    ).not.toBeInTheDocument();
  });

  it('asks accounts with an incomplete profile to complete it first', () => {
    setup({
      kind: 'incomplete',
      completeProfileHref: '/complete-profile?next=%2Fx',
    });
    expect(
      screen.getByRole('link', { name: 'Completar mi perfil' }),
    ).toHaveAttribute('href', '/complete-profile?next=%2Fx');
  });

  it('lets a signed-in user accept, reject or switch account, and shows the mismatch error', async () => {
    const user = userEvent.setup();
    const handlers = setup(
      { kind: 'ready', email: 'wrong@example.test' },
      'Esta invitación fue enviada a otro correo.',
    );
    expect(screen.getByRole('alert')).toHaveTextContent('otro correo');
    await user.click(
      screen.getByRole('button', { name: 'Aceptar invitación' }),
    );
    await user.click(screen.getByRole('button', { name: 'Rechazar' }));
    await user.click(screen.getByRole('button', { name: 'Usar otra cuenta' }));
    expect(handlers.onAccept).toHaveBeenCalledOnce();
    expect(handlers.onReject).toHaveBeenCalledOnce();
    expect(handlers.onSignOut).toHaveBeenCalledOnce();
  });
});
