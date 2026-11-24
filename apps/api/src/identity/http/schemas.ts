import { z } from 'zod';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../domain/password-policy.js';
import { ACCOUNT_TYPE_KEYS } from '../domain/account-type.js';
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

export const accountTypeSchema = z.enum(ACCOUNT_TYPE_KEYS, {
  error: (issue) =>
    issue.input === undefined
      ? REQUIRED
      : 'El tipo de cuenta debe ser PROFESSIONAL o SUPPLIER',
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

const registerBaseSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  accountType: accountTypeSchema,
  /** Required for PROFESSIONAL, forbidden for SUPPLIER (checked below). */
  specialty: z.unknown().optional(),
  password: passwordSchema,
});

export type RegisterInput =
  | {
      accountType: 'PROFESSIONAL';
      name: string;
      email: string;
      password: string;
      specialty: z.infer<typeof specialtySchema>;
    }
  | {
      accountType: 'SUPPLIER';
      name: string;
      email: string;
      password: string;
      specialty?: undefined;
    };

/**
 * HU-007: a PROFESSIONAL registers with a catalog specialty, a SUPPLIER with
 * none (sending one is an error, not silently ignored).
 */
export const registerSchema = registerBaseSchema
  .superRefine((value, ctx) => {
    if (value.accountType === 'PROFESSIONAL') {
      const parsed = specialtySchema.safeParse(value.specialty);
      if (!parsed.success) {
        ctx.addIssue({
          code: 'custom',
          path: ['specialty'],
          message: parsed.error.issues[0]?.message ?? REQUIRED,
        });
      }
    } else if (value.specialty !== undefined && value.specialty !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['specialty'],
        message: 'Las cuentas de proveedor no llevan especialidad',
      });
    }
  })
  .transform((value): RegisterInput => {
    const { specialty, ...rest } = value;
    return value.accountType === 'PROFESSIONAL'
      ? {
          ...rest,
          accountType: 'PROFESSIONAL',
          specialty: specialty as z.infer<typeof specialtySchema>,
        }
      : { ...rest, accountType: 'SUPPLIER' };
  });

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
    /** Can be chosen once (Google accounts); it never changes afterwards. */
    accountType: accountTypeSchema.optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.specialty !== undefined ||
      value.accountType !== undefined,
    {
      message: 'Indica al menos un campo para actualizar',
    },
  );

export const emailChangeSchema = z.object({
  newEmail: emailSchema,
  currentPassword: text().max(1024, 'Contraseña inválida').optional(),
});

export const uuidSchema = z.uuid('Identificador inválido');
