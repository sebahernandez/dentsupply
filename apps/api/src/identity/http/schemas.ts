import { z } from 'zod';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../domain/password-policy.js';
import { SPECIALTY_KEYS } from '../domain/specialty.js';

const REQUIRED = 'Este campo es obligatorio';

/** String that reports a missing value distinctly from a wrong type. */
const text = () =>
  z.string({
    error: (issue) => (issue.input === undefined ? REQUIRED : 'Debe ser texto'),
  });

export const emailSchema = text()
  .transform((value) => value.trim().toLowerCase())
  .pipe(
    z
      .string()
      .min(1, REQUIRED)
      .max(254, 'El email es demasiado largo')
      .pipe(z.email('El email no tiene un formato válido')),
  );

export const nameSchema = text()
  .trim()
  .min(1, 'El nombre es obligatorio')
  .max(120, 'El nombre no puede superar los 120 caracteres');

export const specialtySchema = z.enum(SPECIALTY_KEYS, {
  error: (issue) =>
    issue.input === undefined
      ? REQUIRED
      : 'La especialidad no pertenece al catálogo',
});

export const passwordSchema = text()
  .min(
    PASSWORD_MIN_LENGTH,
    `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`,
  )
  .max(
    PASSWORD_MAX_LENGTH,
    `La contraseña no puede superar los ${PASSWORD_MAX_LENGTH} caracteres`,
  );

/** Opaque single-use token carried by email links. */
export const tokenSchema = text().min(1, REQUIRED).max(512, 'Token inválido');

export const registerSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  specialty: specialtySchema,
  password: passwordSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const emailOnlySchema = z.object({ email: emailSchema });

export const loginSchema = z.object({
  email: emailSchema,
  // Not policy-validated on login: only presence and a sane bound.
  password: text().min(1, REQUIRED).max(1024, 'Contraseña inválida'),
});

export const tokenBodySchema = z.object({ token: tokenSchema });

export const resetPasswordSchema = z.object({
  token: tokenSchema,
  newPassword: passwordSchema,
});

export const updateProfileSchema = z
  .object({
    name: nameSchema.optional(),
    specialty: specialtySchema.optional(),
  })
  .refine(
    (value) => value.name !== undefined || value.specialty !== undefined,
    {
      message: 'Indica al menos un campo para actualizar',
    },
  );

export const emailChangeSchema = z.object({
  newEmail: emailSchema,
  currentPassword: text().max(1024, 'Contraseña inválida').optional(),
});

export const uuidSchema = z.uuid('Identificador inválido');
