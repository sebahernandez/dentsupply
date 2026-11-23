import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SignInForm } from './sign-in-form';

function setup(props: Partial<React.ComponentProps<typeof SignInForm>> = {}) {
  const onSubmit = vi.fn();
  const onGoogle = vi.fn();
  render(
    <SignInForm
      pending={false}
      fieldErrors={{}}
      onSubmit={onSubmit}
      googleAvailable={false}
      googlePending={false}
      onGoogle={onGoogle}
      {...props}
    />,
  );
  return { onSubmit, onGoogle };
}

describe('SignInForm', () => {
  it('hides the Google button unless the API reports Google as configured', () => {
    setup();
    expect(
      screen.queryByRole('button', { name: 'Continuar con Google' }),
    ).not.toBeInTheDocument();
  });

  it('shows the Google button when available and calls back', async () => {
    const user = userEvent.setup();
    const { onGoogle } = setup({ googleAvailable: true });
    await user.click(
      screen.getByRole('button', { name: 'Continuar con Google' }),
    );
    expect(onGoogle).toHaveBeenCalledOnce();
  });

  it('submits credentials and shows API errors', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup({
      formError: 'Email o contraseña incorrectos.',
      fieldErrors: { email: 'El email no tiene un formato válido' },
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Email o contraseña incorrectos.',
    );
    expect(
      screen.getByLabelText('Correo electrónico'),
    ).toHaveAccessibleDescription('El email no tiene un formato válido');
    await user.type(screen.getByLabelText('Contraseña'), 'secret value');
    await user.click(screen.getByRole('button', { name: 'Ingresar' }));
    expect(onSubmit).toHaveBeenCalledWith({
      email: '',
      password: 'secret value',
    });
  });

  it('renders the extra slot (resend verification offer)', () => {
    setup({
      extra: <button type="button">Reenviar correo de verificación</button>,
    });
    expect(
      screen.getByRole('button', { name: 'Reenviar correo de verificación' }),
    ).toBeInTheDocument();
  });
});
