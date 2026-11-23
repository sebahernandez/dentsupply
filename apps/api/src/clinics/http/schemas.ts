import { z } from 'zod';
import { emailSchema, tokenSchema } from '../../identity/http/schemas.js';
import { normalizeRut } from '../domain/rut.js';

export const clinicNameSchema = z
  .string({
    error: (issue) =>
      issue.input === undefined
        ? 'El nombre de la clínica es obligatorio'
        : 'Debe ser texto',
  })
  .trim()
  .min(1, 'El nombre de la clínica es obligatorio')
  .max(120, 'El nombre de la clínica no puede superar los 120 caracteres');

/**
 * Optional RUT: an empty string or null means "no RUT". A value is validated
 * (módulo 11) and normalized to "12345678-5".
 */
export const rutSchema = z
  .union([z.string(), z.null()], { error: 'Debe ser texto' })
  .transform((value, ctx) => {
    if (value === null || value.trim() === '') return null;
    const rut = normalizeRut(value);
    if (rut === null) {
      ctx.addIssue({ code: 'custom', message: 'El RUT no es válido' });
      return z.NEVER;
    }
    return rut;
  });

export const createClinicSchema = z.object({
  name: clinicNameSchema,
  rut: rutSchema.optional(),
});

export const updateClinicSchema = z
  .object({
    name: clinicNameSchema.optional(),
    rut: rutSchema.optional(),
  })
  .refine((value) => value.name !== undefined || value.rut !== undefined, {
    message: 'Indica al menos un campo para actualizar',
  });

export const clinicRoleSchema = z.enum(['ADMIN', 'MEMBER'], {
  error: (issue) =>
    issue.input === undefined ? 'Este campo es obligatorio' : 'Rol inválido',
});

export const changeRoleSchema = z.object({ role: clinicRoleSchema });

export const inviteSchema = z.object({
  email: emailSchema,
  role: clinicRoleSchema,
});

export const invitationTokenSchema = z.object({ token: tokenSchema });
