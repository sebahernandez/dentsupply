import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  EmailChangeForm,
  GooglePanel,
  PasswordPanel,
  ProfileDetailsForm,
} from './profile-forms';

const base = {
  currentEmail: 'ana@example.test',
  pending: false,
  fieldErrors: {},
  reauthPending: false,
  onSubmit: vi.fn(),
  onReauthGoogle: vi.fn(),
};

describe('EmailChangeForm', () => {
  it('asks for the current password when the account has one', () => {
    render(<EmailChangeForm {...base} hasPassword />);
    expect(screen.getByLabelText('Contraseña actual')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Confirmar identidad con Google' }),
    ).not.toBeInTheDocument();
  });

  it('offers the Google re-authentication path to accounts without a password', async () => {
    const user = userEvent.setup();
    const onReauthGoogle = vi.fn();
    render(
      <EmailChangeForm
        {...base}
        hasPassword={false}
        onReauthGoogle={onReauthGoogle}
        reauthNotice="Confirmaste tu identidad con Google."
      />,
    );
    expect(
      screen.queryByLabelText('Contraseña actual'),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Confirmaste tu identidad/)).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Confirmar identidad con Google' }),
    );
    expect(onReauthGoogle).toHaveBeenCalledOnce();
  });

  it('shows a rejected identity confirmation as a form error', () => {
    render(
      <EmailChangeForm
        {...base}
        hasPassword
        formError="No pudimos confirmar tu identidad."
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'No pudimos confirmar tu identidad.',
    );
  });
});

describe('PasswordPanel and GooglePanel', () => {
  it('lets Google-only accounts create a password', async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    render(
      <PasswordPanel hasPassword={false} pending={false} onCreate={onCreate} />,
    );
    await user.click(screen.getByRole('button', { name: 'Crear contraseña' }));
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it('warns that Google is the only way in before unlinking', () => {
    render(
      <GooglePanel
        linked
        hasPassword={false}
        pending={false}
        onLink={vi.fn()}
        onUnlink={vi.fn()}
        formError="Google es tu único método de acceso. Primero crea una contraseña."
      />,
    );
    expect(
      screen.getAllByText(/Google es tu único método de acceso/),
    ).toHaveLength(2);
  });

  it('offers to link Google when it is not linked', () => {
    render(
      <GooglePanel
        linked={false}
        hasPassword
        pending={false}
        onLink={vi.fn()}
        onUnlink={vi.fn()}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Vincular Google' }),
    ).toBeInTheDocument();
  });
});

describe('ProfileDetailsForm', () => {
  const details = {
    specialties: [{ key: 'ORTHODONTICS', label: 'Ortodoncia' }],
    pending: false,
    fieldErrors: {},
    onSubmit: vi.fn(),
  };

  it('shows the account type read-only and the specialty to a professional', () => {
    render(
      <ProfileDetailsForm
        {...details}
        profile={{
          name: 'Ana',
          email: 'a@example.test',
          accountType: 'PROFESSIONAL',
          specialty: 'ORTHODONTICS',
        }}
      />,
    );
    expect(screen.getByTestId('account-type')).toHaveTextContent('Profesional');
    expect(screen.getByLabelText('Especialidad')).toHaveValue('ORTHODONTICS');
  });

  it('hides the specialty from a supplier account', () => {
    render(
      <ProfileDetailsForm
        {...details}
        profile={{
          name: 'Marcela',
          email: 'm@example.test',
          accountType: 'SUPPLIER',
          specialty: null,
        }}
      />,
    );
    expect(screen.getByTestId('account-type')).toHaveTextContent('Proveedor');
    expect(screen.queryByLabelText('Especialidad')).not.toBeInTheDocument();
  });
});
