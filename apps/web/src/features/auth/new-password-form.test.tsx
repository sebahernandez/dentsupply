import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NewPasswordForm } from './new-password-form';

describe('NewPasswordForm', () => {
  it('shows the policy error under the field and keeps the form editable', () => {
    render(
      <NewPasswordForm
        pending={false}
        fieldErrors={{
          newPassword: 'La contraseña no puede superar los 128 caracteres',
        }}
        onSubmit={() => undefined}
      />,
    );
    const field = screen.getByLabelText('Nueva contraseña');
    expect(field).toBeInvalid();
    expect(field).toBeEnabled();
    expect(field).toHaveAccessibleDescription(
      /no puede superar los 128 caracteres/,
    );
  });
});
