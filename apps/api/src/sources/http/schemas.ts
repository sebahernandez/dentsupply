import { z } from 'zod';
import { uuidSchema } from '../../identity/http/schemas.js';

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

export const SOURCE_KINDS = [
  'SHOPIFY',
  'WOOCOMMERCE',
  'PUBLIC',
  'FILE_IMPORT',
] as const;
export const SOURCE_STATUSES = [
  'PENDING_VERIFICATION',
  'ACTIVE',
  'PAUSED',
  'SUSPENDED',
  'REVOKED',
] as const;

export const registerSourceSchema = z.object({
  supplierId: uuidSchema,
  name: text(
    120,
    'El nombre no puede superar los 120 caracteres',
    'El nombre es obligatorio',
  ),
  kind: z.enum(SOURCE_KINDS, {
    error: (issue) =>
      issue.input === undefined ? REQUIRED : 'Tipo de fuente inválido',
  }),
  /** An https URL; the registry keeps only its normalized host. */
  domain: text(
    300,
    'El dominio no puede superar los 300 caracteres',
    'El dominio es obligatorio',
  ),
  /** Public sources: the paths robots.txt must allow (default `/`). */
  productPaths: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(200)
        .refine((p) => p.startsWith('/'), 'Cada ruta debe empezar con /'),
    )
    .max(20)
    .optional(),
});
export type RegisterSourceBody = z.infer<typeof registerSourceSchema>;

const isoInstant = z
  .string({ error: 'La fecha debe ser texto' })
  .trim()
  .transform((value, ctx) => {
    const parsed = new Date(value);
    if (
      !/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?$/.test(value) ||
      Number.isNaN(parsed.getTime())
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          'La fecha debe ser AAAA-MM-DD o una fecha y hora ISO con zona horaria',
      });
      return z.NEVER;
    }
    return parsed;
  });

export const recordEvidenceSchema = z.object({
  basis: z.enum(['WRITTEN_PERMISSION', 'TERMS_AND_ROBOTS'], {
    error: (issue) =>
      issue.input === undefined
        ? REQUIRED
        : 'La base del permiso debe ser WRITTEN_PERMISSION o TERMS_AND_ROBOTS',
  }),
  reference: text(
    2000,
    'La evidencia no puede superar los 2000 caracteres',
    'La evidencia es obligatoria',
  ),
  /** When the person verified it; defaults to now. */
  verifiedAt: isoInstant.optional(),
});
export type RecordEvidenceBody = z.infer<typeof recordEvidenceSchema>;

export const sourceReasonSchema = z.object({
  reason: text(
    500,
    'El motivo no puede superar los 500 caracteres',
    'El motivo es obligatorio',
  ),
});

export const sourceListQuerySchema = z.object({
  status: z.enum(SOURCE_STATUSES).optional(),
  kind: z.enum(SOURCE_KINDS).optional(),
  supplierId: uuidSchema.optional(),
});
export type SourceListQuery = z.infer<typeof sourceListQuerySchema>;

/**
 * The staff's discovery list of a public source (HU-033). Each entry must be
 * https and on the exact host of the source; the registry validates them and
 * rejects the whole list when one is not.
 */
export const publicUrlListSchema = z.object({
  urls: z
    .array(
      z
        .string({ error: 'Cada URL debe ser texto' })
        .trim()
        .min(1, 'Una URL está vacía')
        .max(2000, 'Una URL supera los 2000 caracteres'),
    )
    .max(5000, 'La lista no puede superar las 5.000 URLs'),
});
export type PublicUrlListBody = z.infer<typeof publicUrlListSchema>;
