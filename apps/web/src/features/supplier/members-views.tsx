'use client';

import { useRef, type FormEvent } from 'react';
import { ConfirmButton } from '@/components/form/confirm-button';
import { FormError, SelectField, TextField } from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
import { SectionCard } from '@/components/layout/section-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useFocusFirstError } from '@/hooks/use-focus-first-error';
import type {
  SupplierInvitation,
  SupplierMember,
  SupplierRole,
} from '@/lib/api/types';
import { formatDate } from '@/lib/format';
import { SUPPLIER_INVITATION_STATUS_LABELS } from './labels';
import { SUPPLIER_ROLE_LABELS } from './supplier-views';

const ROLES = ['OWNER', 'MANAGER', 'VIEWER'] as const;

/** What each role can do, shown next to the role pickers (HU-041). */
export const ROLE_EXPLANATIONS: Record<SupplierRole, string> = {
  OWNER: 'Gestiona miembros e integraciones y ve la suscripción.',
  MANAGER: 'Conecta, desconecta y sincroniza integraciones.',
  VIEWER: 'Solo consulta el panel.',
};

// --- Members (OWNER) ----------------------------------------------------------

export function MembersView({
  members,
  selfEmail,
  error,
  onChangeRole,
  onRemove,
}: {
  members: SupplierMember[];
  selfEmail: string;
  error?: string;
  onChangeRole: (member: SupplierMember, role: SupplierRole) => void;
  onRemove: (member: SupplierMember) => Promise<void>;
}) {
  return (
    <SectionCard
      title="Miembros"
      description="Los cambios de rol y las salidas aplican desde la siguiente solicitud de esa persona."
    >
      <FormError>{error}</FormError>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Nombre</TableHead>
            <TableHead>Correo</TableHead>
            <TableHead>Rol</TableHead>
            <TableHead>Ingreso</TableHead>
            <TableHead>
              <span className="sr-only">Acciones</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {members.map((member) => (
            <TableRow key={member.id} data-testid="member-row">
              <TableCell>
                {member.name}
                {member.email === selfEmail ? (
                  <Badge variant="outline" className="ml-2">
                    Tú
                  </Badge>
                ) : null}
              </TableCell>
              <TableCell>{member.email}</TableCell>
              <TableCell>
                <NativeSelect
                  aria-label={`Rol de ${member.name}`}
                  value={member.role}
                  onChange={(event) =>
                    onChangeRole(member, event.target.value as SupplierRole)
                  }
                >
                  {ROLES.map((role) => (
                    <option key={role} value={role}>
                      {SUPPLIER_ROLE_LABELS[role]}
                    </option>
                  ))}
                </NativeSelect>
              </TableCell>
              <TableCell>{formatDate(member.joinedAt)}</TableCell>
              <TableCell>
                <ConfirmButton
                  label="Quitar"
                  ariaLabel={`Quitar a ${member.name}`}
                  title={`¿Quitar a ${member.name}?`}
                  description="Perderá el acceso al panel desde su siguiente solicitud. Para volver necesitará una nueva invitación."
                  confirmLabel="Sí, quitar"
                  onConfirm={() => onRemove(member)}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <ul className="grid gap-1 text-xs text-muted-foreground">
        {ROLES.map((role) => (
          <li key={role}>
            <strong>{SUPPLIER_ROLE_LABELS[role]}:</strong>{' '}
            {ROLE_EXPLANATIONS[role]}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

// --- Invitations (OWNER) ----------------------------------------------------------

export function InviteForm({
  pending,
  formError,
  fieldErrors,
  status,
  onSubmit,
}: {
  pending: boolean;
  formError?: string;
  fieldErrors: Record<string, string>;
  status?: string;
  onSubmit: (values: { email: string; role: SupplierRole }) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSubmit({
      email: String(data.get('email') ?? ''),
      role: String(data.get('role') ?? 'VIEWER') as SupplierRole,
    });
  }
  return (
    <SectionCard
      title="Invitar a una persona"
      description="Recibirá un enlace de un solo uso, válido por 7 días. Solo lo puede aceptar una cuenta de proveedor verificada con ese correo y sin otro proveedor."
    >
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        aria-label="Invitar a una persona"
        className="grid gap-4"
      >
        <FormError>{formError}</FormError>
        {status ? (
          <p role="status" className="text-sm">
            {status}
          </p>
        ) : null}
        <TextField
          name="email"
          type="email"
          label="Correo electrónico"
          autoComplete="off"
          error={fieldErrors.email}
        />
        <SelectField
          name="role"
          label="Rol"
          defaultValue="VIEWER"
          error={fieldErrors.role}
        >
          {ROLES.map((role) => (
            <option key={role} value={role}>
              {SUPPLIER_ROLE_LABELS[role]} — {ROLE_EXPLANATIONS[role]}
            </option>
          ))}
        </SelectField>
        <SubmitButton
          pending={pending}
          pendingLabel="Invitando…"
          className="w-fit"
        >
          Enviar invitación
        </SubmitButton>
      </form>
    </SectionCard>
  );
}

export function InvitationsView({
  invitations,
  error,
  onResend,
  onRevoke,
}: {
  invitations: SupplierInvitation[];
  error?: string;
  onResend: (invitation: SupplierInvitation) => void;
  onRevoke: (invitation: SupplierInvitation) => Promise<void>;
}) {
  return (
    <SectionCard title="Invitaciones">
      <FormError>{error}</FormError>
      {invitations.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Aún no has enviado invitaciones.
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Correo</TableHead>
              <TableHead>Rol</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead>Vence</TableHead>
              <TableHead>
                <span className="sr-only">Acciones</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {invitations.map((invitation) => {
              const open =
                invitation.status === 'PENDING' ||
                invitation.status === 'EXPIRED';
              return (
                <TableRow key={invitation.id} data-testid="invitation-row">
                  <TableCell>{invitation.email}</TableCell>
                  <TableCell>{SUPPLIER_ROLE_LABELS[invitation.role]}</TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        invitation.status === 'PENDING'
                          ? 'secondary'
                          : 'outline'
                      }
                    >
                      {SUPPLIER_INVITATION_STATUS_LABELS[invitation.status]}
                    </Badge>
                  </TableCell>
                  <TableCell>{formatDate(invitation.expiresAt)}</TableCell>
                  <TableCell className="flex flex-wrap gap-2">
                    {open ? (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={`Reenviar a ${invitation.email}`}
                          onClick={() => onResend(invitation)}
                        >
                          Reenviar
                        </Button>
                        {invitation.status === 'PENDING' ? (
                          <ConfirmButton
                            label="Revocar"
                            ariaLabel={`Revocar a ${invitation.email}`}
                            title="¿Revocar la invitación?"
                            description="El enlace enviado dejará de funcionar."
                            confirmLabel="Sí, revocar"
                            onConfirm={() => onRevoke(invitation)}
                          />
                        ) : null}
                      </>
                    ) : null}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </SectionCard>
  );
}
