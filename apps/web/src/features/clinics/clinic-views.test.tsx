import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Invitation, Member } from '@/lib/api/types';
import { ClinicForm, InvitationsTable, MembersTable } from './clinic-views';

const members: Member[] = [
  {
    id: 'm1',
    name: 'Ana Directora',
    email: 'ana@example.test',
    specialty: 'ORTHODONTICS',
    role: 'ADMIN',
    joinedAt: '2026-11-01T12:00:00.000Z',
  },
  {
    id: 'm2',
    name: 'Bruno Miembro',
    email: 'bruno@example.test',
    specialty: null,
    role: 'MEMBER',
    joinedAt: '2026-11-02T12:00:00.000Z',
  },
];
const specialties = [{ key: 'ORTHODONTICS', label: 'Ortodoncia' }];

describe('ClinicForm', () => {
  it('shows the RUT format hint and API errors per field', () => {
    render(
      <ClinicForm
        pending={false}
        fieldErrors={{
          name: 'El nombre de la clínica es obligatorio',
          rut: 'El RUT no es válido',
        }}
        onSubmit={() => undefined}
      />,
    );
    expect(screen.getByLabelText('RUT (opcional)')).toHaveAccessibleDescription(
      /12\.345\.678-5.*El RUT no es válido/,
    );
    expect(screen.getByLabelText('Nombre de la clínica')).toBeInvalid();
    expect(screen.getByLabelText('Nombre de la clínica')).toHaveFocus();
  });
});

describe('ClinicForm (edit)', () => {
  it('is prefilled and shows the API errors for name and RUT', () => {
    render(
      <ClinicForm
        defaultValues={{ name: 'Clínica Sonrisa', rut: '12345678-5' }}
        submitLabel="Guardar cambios"
        pending={false}
        fieldErrors={{
          name: 'El nombre de la clínica no puede superar los 120 caracteres',
          rut: 'El RUT no es válido',
        }}
        onSubmit={() => undefined}
      />,
    );
    expect(screen.getByLabelText('Nombre de la clínica')).toHaveValue(
      'Clínica Sonrisa',
    );
    expect(screen.getByLabelText('RUT (opcional)')).toHaveValue('12345678-5');
    expect(screen.getByLabelText('RUT (opcional)')).toHaveAccessibleDescription(
      /Déjalo vacío para quitarlo.*El RUT no es válido/,
    );
    expect(screen.getByLabelText('Nombre de la clínica')).toBeInvalid();
    expect(
      screen.getByRole('button', { name: 'Guardar cambios' }),
    ).toBeEnabled();
  });

  it('submits an emptied RUT as an empty string', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(
      <ClinicForm
        defaultValues={{ name: 'Clínica Sonrisa', rut: '12345678-5' }}
        submitLabel="Guardar cambios"
        pending={false}
        fieldErrors={{}}
        onSubmit={onSubmit}
      />,
    );
    await user.clear(screen.getByLabelText('RUT (opcional)'));
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Clínica Sonrisa', rut: '' });
  });
});

describe('MembersTable', () => {
  it('shows only the allowed fields and no actions to a plain member', () => {
    render(
      <MembersTable
        members={members}
        specialties={specialties}
        isAdmin={false}
        currentEmail="bruno@example.test"
        onChangeRole={vi.fn()}
        onRemove={vi.fn()}
      />,
    );
    expect(
      screen.getAllByRole('columnheader').map((header) => header.textContent),
    ).toEqual(['Nombre', 'Correo', 'Especialidad', 'Rol', 'Ingreso']);
    expect(screen.getByText('Ortodoncia')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('lets an ADMIN change roles and remove others, but not themselves', async () => {
    const user = userEvent.setup();
    const onChangeRole = vi.fn().mockResolvedValue(undefined);
    render(
      <MembersTable
        members={members}
        specialties={specialties}
        isAdmin
        currentEmail="ana@example.test"
        onChangeRole={onChangeRole}
        onRemove={vi.fn()}
      />,
    );
    await user.selectOptions(
      screen.getByLabelText('Rol de Bruno Miembro'),
      'ADMIN',
    );
    expect(onChangeRole).toHaveBeenCalledWith(members[1], 'ADMIN');
    expect(
      screen.getByRole('button', { name: 'Quitar a Bruno Miembro' }),
    ).toBeInTheDocument();
    const own = screen.getAllByTestId('member-row')[0];
    expect(within(own).queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('InvitationsTable', () => {
  const invitation = (overrides: Partial<Invitation>): Invitation => ({
    id: 'i1',
    email: 'guest@example.test',
    role: 'MEMBER',
    status: 'PENDING',
    expiresAt: '2026-12-01T00:00:00.000Z',
    createdAt: '2026-11-24T00:00:00.000Z',
    ...overrides,
  });

  it('offers resend and revoke only for pending invitations', () => {
    render(
      <InvitationsTable
        invitations={[
          invitation({}),
          invitation({
            id: 'i2',
            email: 'old@example.test',
            status: 'EXPIRED',
          }),
          invitation({
            id: 'i3',
            email: 'no@example.test',
            status: 'REJECTED',
          }),
        ]}
        onResend={vi.fn()}
        onRevoke={vi.fn()}
      />,
    );
    expect(screen.getByText('Pendiente')).toBeInTheDocument();
    expect(screen.getByText('Vencida')).toBeInTheDocument();
    expect(screen.getByText('Rechazada')).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: /^Reenviar invitación/ }),
    ).toHaveLength(1);
    expect(
      screen.getAllByRole('button', { name: /^Revocar invitación/ }),
    ).toHaveLength(1);
  });
});
