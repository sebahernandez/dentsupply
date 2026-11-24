import { HttpStatus } from '@nestjs/common';
import { Prisma } from '@dentsupply/db';
import { apiError } from '../../identity/http/api-error.js';

export const companyAlreadyRegistered = () =>
  apiError(
    HttpStatus.CONFLICT,
    'SUPPLIER_ALREADY_REGISTERED',
    'Esta empresa ya está registrada en DentSupply. Pide acceso al propietario (OWNER) de su cuenta de proveedor.',
  );

export const requestAlreadyOpen = () =>
  apiError(
    HttpStatus.CONFLICT,
    'REQUEST_ALREADY_OPEN',
    'Ya tienes una solicitud en revisión. Puedes cancelarla para enviar otra.',
  );

export const requestNotPending = () =>
  apiError(
    HttpStatus.CONFLICT,
    'REQUEST_NOT_PENDING',
    'La solicitud ya no está pendiente.',
  );

export const conflictOfInterest = () =>
  apiError(
    HttpStatus.FORBIDDEN,
    'CONFLICT_OF_INTEREST',
    'No puedes decidir esta solicitud: eres quien la envió o tienes un rol en un proveedor.',
  );

export const alreadySupplierMember = () =>
  apiError(
    HttpStatus.CONFLICT,
    'ALREADY_SUPPLIER_MEMBER',
    'Tu cuenta ya pertenece a un proveedor.',
  );

export const lastOwner = () =>
  apiError(
    HttpStatus.CONFLICT,
    'LAST_OWNER',
    'El proveedor debe conservar al menos un propietario (OWNER). Asigna ese rol a otro miembro primero.',
  );

export const invalidSupplierInvitation = () =>
  apiError(
    HttpStatus.BAD_REQUEST,
    'INVALID_INVITATION',
    'La invitación no es válida: venció, fue revocada, ya se usó o el enlace fue alterado.',
  );

export const notFound = () =>
  apiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'No encontrado.');

/** True when a unique-constraint violation names the given column or index. */
export function isUniqueViolation(error: unknown, needle: string): boolean {
  if (
    !(error instanceof Prisma.PrismaClientKnownRequestError) ||
    error.code !== 'P2002'
  ) {
    return false;
  }
  return JSON.stringify(error.meta ?? {})
    .toLowerCase()
    .includes(needle.toLowerCase());
}

/** True for any unique violation (P2002), whatever the constraint. */
export const isAnyUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

/**
 * True when PostgreSQL rejected a row with an exclusion constraint (SQLSTATE
 * 23P01). Prisma has no dedicated code for it, so the driver error is
 * inspected.
 */
export function isExclusionViolation(error: unknown): boolean {
  const text = `${(error as Error)?.message ?? ''} ${safeJson(error)}`;
  return text.includes('23P01') || text.includes('no_overlap');
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, (_key, v) =>
      typeof v === 'bigint' ? v.toString() : (v as unknown),
    );
  } catch {
    return '';
  }
}
