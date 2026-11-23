'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { ConfirmButton } from '@/components/form/confirm-button';
import { FormError, StatusMessage } from '@/components/form/fields';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { SectionCard } from '@/components/layout/section-card';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { useAuthenticatedUser } from '@/features/session/use-authenticated-user';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import { isApiError } from '@/lib/api/client';
import type { ClinicRole, Invitation, Member } from '@/lib/api/types';
import {
  describeError,
  errorMessage,
  messageForCode,
} from '@/lib/errors/messages';
import {
  ClinicList,
  ClinicForm,
  InvitationsTable,
  InviteForm,
  MembersTable,
  ROLE_LABELS,
} from './clinic-views';

export function ClinicsContainer() {
  const load = useCallback(
    (signal: AbortSignal) => api.clinics({ signal }),
    [],
  );
  const { resource, reload } = useResource(load);
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-2xl font-semibold">Mis clínicas</h1>
        <Link href="/clinics/new" className={buttonVariants()}>
          Crear clínica
        </Link>
      </div>
      {resource.status === 'loading' ? <PageLoading /> : null}
      {resource.status === 'error' ? (
        <PageError message={errorMessage(resource.error)} onRetry={reload} />
      ) : null}
      {resource.status === 'ready' ? (
        <ClinicList clinics={resource.data.clinics} />
      ) : null}
    </div>
  );
}

export function NewClinicContainer() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleSubmit(values: { name: string; rut: string }) {
    setPending(true);
    setFormError(undefined);
    setFieldErrors({});
    try {
      const { clinic } = await api.createClinic({
        name: values.name,
        rut: values.rut.trim() === '' ? null : values.rut,
      });
      router.replace(`/clinics/${clinic.id}`);
    } catch (error) {
      const failure = describeError(error);
      setFieldErrors(failure.fields);
      setFormError(failure.formError);
      setPending(false);
    }
  }

  return (
    <div className="mx-auto grid w-full max-w-md gap-4">
      <h1 className="font-heading text-2xl font-semibold">Crear clínica</h1>
      <p className="text-sm text-muted-foreground">
        Quedarás como administrador. Tus búsquedas, listas, documentos y
        solicitudes siguen siendo privados: ningún miembro de la clínica puede
        verlos.
      </p>
      <ClinicForm
        pending={pending}
        formError={formError}
        fieldErrors={fieldErrors}
        onSubmit={handleSubmit}
      />
    </div>
  );
}

export function ClinicDetailContainer({ clinicId }: { clinicId: string }) {
  const user = useAuthenticatedUser();
  const router = useRouter();

  const loadClinic = useCallback(
    (signal: AbortSignal) => api.clinic(clinicId, { signal }),
    [clinicId],
  );
  const loadMembers = useCallback(
    (signal: AbortSignal) => api.members(clinicId, { signal }),
    [clinicId],
  );
  const loadSpecialties = useCallback(
    (signal: AbortSignal) => api.specialties({ signal }),
    [],
  );
  const { resource: clinic, reload: reloadClinic } = useResource(loadClinic);
  const { resource: members, reload: reloadMembers } = useResource(loadMembers);
  const { resource: specialties } = useResource(loadSpecialties);

  const [actionError, setActionError] = useState<string>();
  const isAdmin =
    clinic.status === 'ready' && clinic.data.clinic.role === 'ADMIN';

  /** Runs a mutation; any failure is shown once at the top of the page. */
  async function run(action: () => Promise<void>) {
    setActionError(undefined);
    try {
      await action();
    } catch (error) {
      setActionError(errorMessage(error));
      // The caller's role may have changed (for example they were removed).
      reloadClinic();
      reloadMembers();
    }
  }

  async function changeRole(member: Member, role: ClinicRole) {
    await run(async () => {
      await api.changeMemberRole(clinicId, member.id, role);
      reloadMembers();
      reloadClinic();
    });
  }
  async function removeMember(member: Member) {
    await run(async () => {
      await api.removeMember(clinicId, member.id);
      reloadMembers();
    });
  }
  async function leave() {
    await run(async () => {
      await api.leaveClinic(clinicId);
      router.replace('/clinics');
    });
  }

  if (clinic.status === 'loading') return <PageLoading />;
  if (clinic.status === 'error') {
    const notFound = isApiError(clinic.error) && clinic.error.status === 404;
    return (
      <div className="grid gap-4">
        <PageError
          message={
            notFound
              ? 'No encontramos esta clínica.'
              : errorMessage(clinic.error)
          }
          onRetry={notFound ? undefined : reloadClinic}
        />
        <Link
          href="/clinics"
          className={buttonVariants({ variant: 'outline' })}
        >
          Volver a mis clínicas
        </Link>
      </div>
    );
  }

  const { name, rut, role } = clinic.data.clinic;
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <Link
            href="/clinics"
            className="text-sm text-muted-foreground underline underline-offset-4"
          >
            Mis clínicas
          </Link>
          <h1 className="font-heading text-2xl font-semibold">{name}</h1>
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            {rut ? <span>RUT {rut}</span> : null}
            <Badge variant={role === 'ADMIN' ? 'default' : 'secondary'}>
              {ROLE_LABELS[role]}
            </Badge>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdmin ? (
            <Link
              href={`/clinics/${clinicId}/edit`}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              Editar clínica
            </Link>
          ) : null}
          <ConfirmButton
            label="Salir de la clínica"
            variant="outline"
            title="¿Salir de la clínica?"
            description="Dejarás de ser miembro pero conservas tu cuenta y tus datos privados. Para volver necesitarás una nueva invitación."
            confirmLabel="Salir de la clínica"
            onConfirm={leave}
          />
        </div>
      </div>

      <FormError>{actionError}</FormError>

      <SectionCard
        title="Miembros"
        description="Nombre, correo, especialidad, rol y fecha de ingreso de cada miembro."
      >
        {members.status === 'loading' ? <PageLoading /> : null}
        {members.status === 'error' ? (
          <PageError
            message={errorMessage(members.error)}
            onRetry={reloadMembers}
          />
        ) : null}
        {members.status === 'ready' ? (
          <MembersTable
            members={members.data.members}
            specialties={
              specialties.status === 'ready' ? specialties.data.specialties : []
            }
            isAdmin={isAdmin}
            currentEmail={user.email}
            onChangeRole={changeRole}
            onRemove={removeMember}
          />
        ) : null}
      </SectionCard>

      {isAdmin ? <InvitationsSection clinicId={clinicId} /> : null}
    </div>
  );
}

/** Only mounted for ADMINs: members never request invitations. */
function InvitationsSection({ clinicId }: { clinicId: string }) {
  const load = useCallback(
    (signal: AbortSignal) => api.invitations(clinicId, { signal }),
    [clinicId],
  );
  const { resource, reload } = useResource(load);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<string>();
  const [actionStatus, setActionStatus] = useState<string>();

  async function invite(values: { email: string; role: ClinicRole }) {
    setPending(true);
    setStatus(undefined);
    setFormError(undefined);
    setFieldErrors({});
    try {
      await api.invite(clinicId, values);
      // Same answer whether or not the address already has an account.
      setStatus(
        'Invitación enviada. El invitado recibirá un enlace válido por 7 días.',
      );
      reload();
    } catch (error) {
      const failure = describeError(error);
      setFieldErrors(failure.fields);
      setFormError(failure.formError);
    } finally {
      setPending(false);
    }
  }

  async function mutate(action: () => Promise<void>, success: string) {
    setActionError(undefined);
    setActionStatus(undefined);
    try {
      await action();
      setActionStatus(success);
      reload();
    } catch (error) {
      setActionError(errorMessage(error));
      reload();
    }
  }

  return (
    <SectionCard
      title="Invitaciones"
      description="Solo los administradores ven y gestionan las invitaciones. Cada enlace es de un solo uso y vence en 7 días."
    >
      <InviteForm
        pending={pending}
        status={status}
        formError={formError}
        fieldErrors={fieldErrors}
        onSubmit={invite}
      />
      <FormError>{actionError}</FormError>
      <StatusMessage tone="success">{actionStatus}</StatusMessage>
      {resource.status === 'loading' ? <PageLoading /> : null}
      {resource.status === 'error' ? (
        <PageError message={errorMessage(resource.error)} onRetry={reload} />
      ) : null}
      {resource.status === 'ready' ? (
        <InvitationsTable
          invitations={resource.data.invitations}
          onResend={(invitation: Invitation) =>
            mutate(async () => {
              await api.resendInvitation(clinicId, invitation.id);
            }, `Reenviamos la invitación a ${invitation.email}; el enlace anterior dejó de funcionar.`)
          }
          onRevoke={(invitation: Invitation) =>
            mutate(
              () => api.revokeInvitation(clinicId, invitation.id),
              `Revocamos la invitación a ${invitation.email}.`,
            )
          }
        />
      ) : null}
    </SectionCard>
  );
}

/** HU-012: edit name and RUT. Only ADMINs; the API enforces it as well. */
export function EditClinicContainer({ clinicId }: { clinicId: string }) {
  const load = useCallback(
    (signal: AbortSignal) => api.clinic(clinicId, { signal }),
    [clinicId],
  );
  const { resource, reload } = useResource(load);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleSubmit(values: { name: string; rut: string }) {
    setPending(true);
    setStatus(undefined);
    setFormError(undefined);
    setFieldErrors({});
    try {
      await api.updateClinic(clinicId, {
        name: values.name,
        // An empty RUT clears it.
        rut: values.rut.trim() === '' ? null : values.rut,
      });
      setStatus('Cambios guardados.');
    } catch (error) {
      const failure = describeError(error);
      setFieldErrors(failure.fields);
      setFormError(failure.formError);
    } finally {
      setPending(false);
    }
  }

  const back = (
    <Link
      href={`/clinics/${clinicId}`}
      className={buttonVariants({ variant: 'outline' })}
    >
      Volver a la clínica
    </Link>
  );
  if (resource.status === 'loading') return <PageLoading />;
  if (resource.status === 'error') {
    const notFound =
      isApiError(resource.error) && resource.error.status === 404;
    return (
      <div className="grid gap-4">
        <PageError
          message={
            notFound
              ? 'No encontramos esta clínica.'
              : errorMessage(resource.error)
          }
          onRetry={notFound ? undefined : reload}
        />
        <Link
          href="/clinics"
          className={buttonVariants({ variant: 'outline' })}
        >
          Volver a mis clínicas
        </Link>
      </div>
    );
  }
  const clinic = resource.data.clinic;
  if (clinic.role !== 'ADMIN') {
    return (
      <div className="grid gap-4">
        <PageError message={messageForCode('CLINIC_ADMIN_REQUIRED')} />
        {back}
      </div>
    );
  }
  return (
    <div className="mx-auto grid w-full max-w-md gap-4">
      <h1 className="font-heading text-2xl font-semibold">Editar clínica</h1>
      <ClinicForm
        defaultValues={{ name: clinic.name, rut: clinic.rut ?? '' }}
        submitLabel="Guardar cambios"
        pendingLabel="Guardando…"
        cancelHref={`/clinics/${clinicId}`}
        pending={pending}
        status={status}
        formError={formError}
        fieldErrors={fieldErrors}
        onSubmit={handleSubmit}
      />
    </div>
  );
}
