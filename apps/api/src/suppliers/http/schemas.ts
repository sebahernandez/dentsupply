import { z } from 'zod';
import { emailSchema, tokenSchema } from '../../identity/http/schemas.js';
import { normalizeRut } from '../../clinics/domain/rut.js';
import { parseSantiagoLocal } from '@dentsupply/catalog';
import {
  SUPPLIER_PLATFORMS,
  normalizeHttpsUrl,
  normalizePhone,
} from '../domain/supplier-request.js';

const REQUIRED = 'Este campo es obligatorio';

const text = (max: number, tooLong: string, requiredMessage = REQUIRED) =>
  z
    .string({
      error: (issue) =>
        issue.input === undefined ? REQUIRED : 'Debe ser texto',
    })
    .trim()
    .min(1, requiredMessage)
    .max(max, tooLong);

export const supplierRequestSchema = z.object({
  legalName: text(
    200,
    'La razón social no puede superar los 200 caracteres',
    'La razón social es obligatoria',
  ),
  /** Required (unlike the optional RUT of a clinic): módulo 11, normalized. */
  rut: z
    .string({
      error: (issue) =>
        issue.input === undefined
          ? 'El RUT de la empresa es obligatorio'
          : 'Debe ser texto',
    })
    .transform((value, ctx) => {
      const rut = normalizeRut(value);
      if (rut === null) {
        ctx.addIssue({
          code: 'custom',
          message:
            value.trim() === ''
              ? 'El RUT de la empresa es obligatorio'
              : 'El RUT no es válido',
        });
        return z.NEVER;
      }
      return rut;
    }),
  website: z
    .string({
      error: (issue) =>
        issue.input === undefined ? REQUIRED : 'Debe ser texto',
    })
    .transform((value, ctx) => {
      if (value.trim() === '') {
        ctx.addIssue({ code: 'custom', message: REQUIRED });
        return z.NEVER;
      }
      const url = normalizeHttpsUrl(value);
      if (url === null || url.length > 2048) {
        ctx.addIssue({
          code: 'custom',
          message: 'El sitio web debe ser una dirección https válida',
        });
        return z.NEVER;
      }
      return url;
    }),
  contactName: text(
    120,
    'El nombre de contacto no puede superar los 120 caracteres',
    'El nombre de contacto es obligatorio',
  ),
  contactPhone: z
    .string({
      error: (issue) =>
        issue.input === undefined ? REQUIRED : 'Debe ser texto',
    })
    .transform((value, ctx) => {
      if (value.trim() === '') {
        ctx.addIssue({ code: 'custom', message: REQUIRED });
        return z.NEVER;
      }
      const phone = normalizePhone(value);
      if (phone === null) {
        ctx.addIssue({
          code: 'custom',
          message: 'El teléfono de contacto no es válido',
        });
        return z.NEVER;
      }
      return phone;
    }),
  platform: z.enum(SUPPLIER_PLATFORMS as [string, ...string[]], {
    error: (issue) =>
      issue.input === undefined
        ? REQUIRED
        : 'La plataforma debe ser SHOPIFY, WOOCOMMERCE, OTHER o NONE',
  }) as z.ZodType<'SHOPIFY' | 'WOOCOMMERCE' | 'OTHER' | 'NONE'>,
  message: z
    .string({ error: 'Debe ser texto' })
    .trim()
    .max(1000, 'El mensaje no puede superar los 1000 caracteres')
    .transform((value) => (value === '' ? undefined : value))
    .optional(),
});
export type SupplierRequestInput = z.infer<typeof supplierRequestSchema>;

export const approveRequestSchema = z.object({
  note: z
    .string({ error: 'Debe ser texto' })
    .trim()
    .max(1000, 'La nota no puede superar los 1000 caracteres')
    .transform((value) => (value === '' ? undefined : value))
    .optional(),
});

export const rejectRequestSchema = z.object({
  reason: text(
    500,
    'El motivo no puede superar los 500 caracteres',
    'El motivo es obligatorio',
  ),
});

export const queueQuerySchema = z.object({
  status: z
    .enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'ALL'])
    .optional(),
});

const localDateTime = (label: string) =>
  z
    .string({
      error: (issue) =>
        issue.input === undefined ? REQUIRED : 'Debe ser texto',
    })
    .transform((value, ctx) => {
      const parsed = parseSantiagoLocal(value);
      if (parsed === null) {
        ctx.addIssue({
          code: 'custom',
          message: `${label} debe ser una fecha (AAAA-MM-DD) o fecha y hora (AAAA-MM-DDTHH:mm) en hora de Santiago, sin zona horaria`,
        });
        return z.NEVER;
      }
      return parsed;
    });

export const subscriptionPeriodSchema = z.object({
  startsAt: localDateTime('El inicio'),
  endsAt: localDateTime('El término'),
  paymentReference: text(
    200,
    'La referencia del pago no puede superar los 200 caracteres',
    'La referencia del pago es obligatoria',
  ),
});
export type SubscriptionPeriodInput = z.infer<typeof subscriptionPeriodSchema>;

export const supplierRoleSchema = z.enum(['OWNER', 'MANAGER', 'VIEWER'], {
  error: (issue) => (issue.input === undefined ? REQUIRED : 'Rol inválido'),
});
export const changeRoleSchema = z.object({ role: supplierRoleSchema });
export const inviteSchema = z.object({
  email: emailSchema,
  role: supplierRoleSchema,
});
export const invitationTokenSchema = z.object({ token: tokenSchema });

// ---- Own catalog, analytics and audit (HU-053, HU-055, HU-059) -------------

const positivePage = z.coerce
  .number({ error: 'La página debe ser un número' })
  .int('La página debe ser un número entero')
  .min(1, 'La página debe ser al menos 1')
  .max(100_000, 'La página es demasiado grande')
  .default(1);

export const catalogQuerySchema = z.object({
  page: positivePage,
  state: z.enum(['CURRENT', 'NOT_CURRENT', 'IN_REVIEW']).optional(),
  sourceId: z.uuid({ error: 'La fuente no es válida' }).optional(),
  q: z.string().trim().min(1).max(100).optional(),
});
export type CatalogQueryInput = z.infer<typeof catalogQuerySchema>;

const isoDate = z
  .string({ error: 'La fecha debe ser texto' })
  .trim()
  .refine(
    (value) =>
      /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?$/.test(value) &&
      !Number.isNaN(new Date(value).getTime()),
    'La fecha debe ser AAAA-MM-DD o una fecha y hora ISO con zona horaria',
  )
  .transform((value) => new Date(value));

export const auditQuerySchema = z.object({
  page: positivePage,
  from: isoDate.optional(),
  to: isoDate.optional(),
  action: z.string().trim().min(1).max(100).optional(),
  targetType: z.string().trim().min(1).max(50).optional(),
  targetId: z.string().trim().min(1).max(100).optional(),
});
export type AuditQueryInput = z.infer<typeof auditQuerySchema>;
