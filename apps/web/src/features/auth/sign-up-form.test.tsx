import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SignUpForm } from './sign-up-form';

const specialties = [
  { key: 'GENERAL_DENTISTRY', label: 'Odontología general' },
  { key: 'ORTHODONTICS', label: 'Ortodoncia' },
];

function setup(props: Partial<React.ComponentProps<typeof SignUpForm>> = {}) {
  const onSubmit = vi.fn();
  render(
    <SignUpForm
      specialties={specialties}
      pending={false}
      fieldErrors={{}}
      onSubmit={onSubmit}
      {...props}
    />,
  );
  return { onSubmit };
}

describe('SignUpForm', () => {
  it('shows the password length hint and, for a professional, the catalog', async () => {
    const user = userEvent.setup();
    setup();
    expect(screen.getByLabelText('Contraseña')).toHaveAccessibleDescription(
      /entre 12 y 128 caracteres/i,
    );
    await user.selectOptions(
      screen.getByLabelText('Tipo de cuenta'),
      'PROFESSIONAL',
    );
    expect(
      screen.getByRole('option', { name: 'Ortodoncia' }),
    ).toBeInTheDocument();
  });

  it('Registro de proveedor: a supplier is asked for no specialty and sends none', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup();
    expect(screen.queryByLabelText('Especialidad')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Nombre'), 'Marcela Proveedora');
    await user.type(
      screen.getByLabelText('Correo electrónico'),
      'm@example.test',
    );
    await user.selectOptions(
      screen.getByLabelText('Tipo de cuenta'),
      'SUPPLIER',
    );
    expect(screen.queryByLabelText('Especialidad')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Contraseña'), 'a long passphrase!');
    await user.click(screen.getByRole('button', { name: 'Crear cuenta' }));
    expect(onSubmit).toHaveBeenCalledWith({
      name: 'Marcela Proveedora',
      email: 'm@example.test',
      accountType: 'SUPPLIER',
      specialty: '',
      password: 'a long passphrase!',
    });
  });

  it('switching back from professional to supplier drops the specialty', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup();
    const type = screen.getByLabelText('Tipo de cuenta');
    await user.selectOptions(type, 'PROFESSIONAL');
    await user.selectOptions(
      screen.getByLabelText('Especialidad'),
      'ORTHODONTICS',
    );
    await user.selectOptions(type, 'SUPPLIER');
    await user.click(screen.getByRole('button', { name: 'Crear cuenta' }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ accountType: 'SUPPLIER', specialty: '' }),
    );
  });

  it('shows the API error of the account type field', () => {
    setup({ fieldErrors: { accountType: 'Este campo es obligatorio' } });
    expect(screen.getByLabelText('Tipo de cuenta')).toHaveAccessibleDescription(
      /Este campo es obligatorio/,
    );
  });

  it('submits what the user typed', async () => {
    const user = userEvent.setup();
    const { onSubmit } = setup();
    await user.type(screen.getByLabelText('Nombre'), 'Camila Rojas');
    await user.type(
      screen.getByLabelText('Correo electrónico'),
      'c@example.test',
    );
    await user.selectOptions(
      screen.getByLabelText('Tipo de cuenta'),
      'PROFESSIONAL',
    );
    await user.selectOptions(
      screen.getByLabelText('Especialidad'),
      'ORTHODONTICS',
    );
    await user.type(screen.getByLabelText('Contraseña'), 'a long passphrase!');
    await user.click(screen.getByRole('button', { name: 'Crear cuenta' }));
    expect(onSubmit).toHaveBeenCalledWith({
      name: 'Camila Rojas',
      email: 'c@example.test',
      accountType: 'PROFESSIONAL',
      specialty: 'ORTHODONTICS',
      password: 'a long passphrase!',
    });
  });

  it('links each API field error to its input and focuses the first one', () => {
    setup({
      fieldErrors: {
        name: 'El nombre es obligatorio',
        password: 'La contraseña debe tener al menos 12 caracteres',
      },
    });
    const name = screen.getByLabelText('Nombre');
    expect(name).toBeInvalid();
    expect(name).toHaveAccessibleDescription('El nombre es obligatorio');
    expect(name).toHaveFocus();
    const password = screen.getByLabelText('Contraseña');
    expect(password).toHaveAttribute('aria-invalid', 'true');
    expect(password).toHaveAccessibleDescription(
      /entre 12 y 128 caracteres.*al menos 12 caracteres/i,
    );
    expect(screen.getByLabelText('Correo electrónico')).not.toBeInvalid();
  });

  it('announces a form-level error and disables the button while pending', () => {
    setup({ formError: 'Ocurrió un error inesperado.', pending: true });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Ocurrió un error inesperado.',
    );
    expect(
      screen.getByRole('button', { name: 'Creando cuenta…' }),
    ).toBeDisabled();
  });
});
