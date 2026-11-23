'use client';

import Link from 'next/link';
import { useRef, type FormEvent } from 'react';
import {
  FormError,
  SelectField,
  StatusMessage,
  TextField,
} from '@/components/form/fields';
import { ConfirmButton } from '@/components/form/confirm-button';
import { SubmitButton } from '@/components/form/submit-button';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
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
  ClinicRole,
  Invitation,
  InvitationStatus,
  Member,
  MyClinic,
  SpecialtyOption,
} from '@/lib/api/types';
import { formatDate } from '@/lib/format';

export const ROLE_LABELS: Record<ClinicRole, string> = {
  ADMIN: 'Administrador',
  MEMBER: 'Miembro',
};

export const INVITATION_STATUS_LABELS: Record<InvitationStatus, string> = {
  PENDING: 'Pendiente',
  REJECTED: 'Rechazada',
  REVOKED: 'Revocada',
  EXPIRED: 'Vencida',
};

// --- My clinics (HU-014) --------------------------------------------------

export function ClinicList({ clinics }: { clinics: MyClinic[] }) {
  if (clinics.length === 0) {
    return (
      <p className="rounded-lg border p-6 text-sm text-muted-foreground">
        Aún no perteneces a ninguna clínica. Crea una o abre el enlace de una
        invitación.
      </p>
    );
  }
  return (
    <ul className="grid gap-3">
      {clinics.map((clinic) => (
        <li key={clinic.id} className="rounded-lg border p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="grid gap-0.5">
              <Link
                href={`/clinics/${clinic.id}`}
                className="font-medium underline-offset-4 hover:underline"
              >
                {clinic.name}
              </Link>
              <span className="text-xs text-muted-foreground">
                {clinic.rut ? `RUT ${clinic.rut} · ` : ''}Desde{' '}
                {formatDate(clinic.joinedAt)}
              </span>
            </div>
            <Badge variant={clinic.role === 'ADMIN' ? 'default' : 'secondary'}>
              {ROLE_LABELS[clinic.role]}
            </Badge>
          </div>
        </li>
      ))}
    </ul>
  );
}

// --- Create clinic (HU-012) -----------------------------------------------

export function ClinicForm({
  defaultValues = { name: '', rut: '' },
  submitLabel = 'Crear clínica',
  pendingLabel = 'Creando…',
  cancelHref = '/clinics',
  pending,
  status,
  formError,
  fieldErrors,
  onSubmit,
}: {
  defaultValues?: { name: string; rut: string };
  submitLabel?: string;
  pendingLabel?: string;
  cancelHref?: string;
  pending: boolean;
  status?: string;
  formError?: string;
  fieldErrors: Record<string, string>;
  onSubmit: (values: { name: string; rut: string }) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSubmit({
      name: String(data.get('name') ?? ''),
      rut: String(data.get('rut') ?? ''),
    });
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      className="grid gap-4"
    >
      <FormError>{formError}</FormError>
      <TextField
        name="name"
        label="Nombre de la clínica"
        autoComplete="organization"
        hint="Hasta 120 caracteres."
        defaultValue={defaultValues.name}
        error={fieldErrors.name}
      />
      <TextField
        name="rut"
        label="RUT (opcional)"
        placeholder="12.345.678-5"
        hint="Formato 12.345.678-5; se valida el dígito verificador. Déjalo vacío para quitarlo."
        defaultValue={defaultValues.rut}
        error={fieldErrors.rut}
      />
      <div className="flex gap-3">
        <SubmitButton pending={pending} pendingLabel={pendingLabel}>
          {submitLabel}
        </SubmitButton>
        <Link
          href={cancelHref}
          className={buttonVariants({ variant: 'outline' })}
        >
          Cancelar
        </Link>
      </div>
      <StatusMessage tone="success">{status}</StatusMessage>
    </form>
  );
}

// --- Members (HU-013..HU-015) -----------------------------------------------

export function MembersTable({
  members,
  specialties,
  isAdmin,
  currentEmail,
  onChangeRole,
  onRemove,
}: {
  members: Member[];
  specialties: SpecialtyOption[];
  isAdmin: boolean;
  currentEmail: string;
  onChangeRole: (member: Member, role: ClinicRole) => Promise<void>;
  onRemove: (member: Member) => Promise<void>;
}) {
  const specialtyLabel = (key: string | null) =>
    key
      ? (specialties.find((option) => option.key === key)?.label ?? key)
      : '—';
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Nombre</TableHead>
          <TableHead>Correo</TableHead>
          <TableHead>Especialidad</TableHead>
          <TableHead>Rol</TableHead>
          <TableHead>Ingreso</TableHead>
          {isAdmin ? (
            <TableHead className="text-right">Acciones</TableHead>
          ) : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {members.map((member) => {
          const isSelf = member.email === currentEmail;
          return (
            <TableRow key={member.id} data-testid="member-row">
              <TableCell>{member.name}</TableCell>
              <TableCell>{member.email}</TableCell>
              <TableCell>{specialtyLabel(member.specialty)}</TableCell>
              <TableCell>
                {isAdmin ? (
                  <MemberRoleSelect
                    member={member}
                    onChange={(role) => onChangeRole(member, role)}
                  />
                ) : (
                  <Badge
                    variant={member.role === 'ADMIN' ? 'default' : 'secondary'}
                  >
                    {ROLE_LABELS[member.role]}
                  </Badge>
                )}
              </TableCell>
              <TableCell>{formatDate(member.joinedAt)}</TableCell>
              {isAdmin ? (
                <TableCell className="text-right">
                  {isSelf ? null : (
                    <ConfirmButton
                      label="Quitar"
                      ariaLabel={`Quitar a ${member.name}`}
                      title={`¿Quitar a ${member.name}?`}
                      description="Perderá el acceso a esta clínica desde su siguiente solicitud. Conserva su cuenta y sus datos privados; para volver necesitará una nueva invitación."
                      confirmLabel="Quitar de la clínica"
                      onConfirm={() => onRemove(member)}
                    />
                  )}
                </TableCell>
              ) : null}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

function MemberRoleSelect({
  member,
  onChange,
}: {
  member: Member;
  onChange: (role: ClinicRole) => Promise<void>;
}) {
  return (
    <NativeSelect
      aria-label={`Rol de ${member.name}`}
      value={member.role}
      size="sm"
      className="w-36"
      onChange={(event) => void onChange(event.target.value as ClinicRole)}
    >
      <option value="ADMIN">{ROLE_LABELS.ADMIN}</option>
      <option value="MEMBER">{ROLE_LABELS.MEMBER}</option>
    </NativeSelect>
  );
}

// --- Invitations (HU-013, ADMIN only) ---------------------------------------

export function InviteForm({
  pending,
  status,
  formError,
  fieldErrors,
  onSubmit,
}: {
  pending: boolean;
  status?: string;
  formError?: string;
  fieldErrors: Record<string, string>;
  onSubmit: (values: { email: string; role: ClinicRole }) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSubmit({
      email: String(data.get('email') ?? ''),
      role: String(data.get('role') ?? 'MEMBER') as ClinicRole,
    });
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      className="grid gap-4"
    >
      <FormError>{formError}</FormError>
      <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
        <TextField
          name="email"
          type="email"
          label="Correo del invitado"
          autoComplete="off"
          error={fieldErrors.email}
        />
        <SelectField
          name="role"
          label="Rol"
          defaultValue="MEMBER"
          error={fieldErrors.role}
        >
          <option value="MEMBER">{ROLE_LABELS.MEMBER}</option>
          <option value="ADMIN">{ROLE_LABELS.ADMIN}</option>
        </SelectField>
      </div>
      <SubmitButton
        pending={pending}
        pendingLabel="Enviando…"
        className="w-fit"
      >
        Enviar invitación
      </SubmitButton>
      <StatusMessage tone="success">{status}</StatusMessage>
    </form>
  );
}

export function InvitationsTable({
  invitations,
  onResend,
  onRevoke,
}: {
  invitations: Invitation[];
  onResend: (invitation: Invitation) => Promise<void>;
  onRevoke: (invitation: Invitation) => Promise<void>;
}) {
  if (invitations.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">No hay invitaciones.</p>
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Correo</TableHead>
          <TableHead>Rol</TableHead>
          <TableHead>Estado</TableHead>
          <TableHead>Vence</TableHead>
          <TableHead className="text-right">Acciones</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {invitations.map((invitation) => (
          <TableRow key={invitation.id} data-testid="invitation-row">
            <TableCell>{invitation.email}</TableCell>
            <TableCell>{ROLE_LABELS[invitation.role]}</TableCell>
            <TableCell>
              <Badge
                variant={
                  invitation.status === 'PENDING' ? 'default' : 'outline'
                }
              >
                {INVITATION_STATUS_LABELS[invitation.status]}
              </Badge>
            </TableCell>
            <TableCell>{formatDate(invitation.expiresAt)}</TableCell>
            <TableCell className="text-right">
              {invitation.status === 'PENDING' ? (
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Reenviar invitación a ${invitation.email}`}
                    onClick={() => void onResend(invitation)}
                  >
                    Reenviar
                  </Button>
                  <ConfirmButton
                    label="Revocar"
                    ariaLabel={`Revocar invitación a ${invitation.email}`}
                    title="¿Revocar la invitación?"
                    description="El enlace enviado dejará de funcionar."
                    confirmLabel="Revocar invitación"
                    onConfirm={() => onRevoke(invitation)}
                  />
                </div>
              ) : null}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
