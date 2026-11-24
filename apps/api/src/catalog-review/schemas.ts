import { z } from 'zod';

const REQUIRED = 'Este campo es obligatorio';

/** Mandatory motive of every manual decision. */
export const reasonSchema = z
  .string({
    error: (issue) => (issue.input === undefined ? REQUIRED : 'Debe ser texto'),
  })
  .trim()
  .min(1, 'El motivo es obligatorio')
  .max(500, 'El motivo no puede superar los 500 caracteres');

export const queueQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.uuid('Cursor inválido').optional(),
});
export type QueueQuery = z.infer<typeof queueQuerySchema>;

export const variantsQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
});

export const linkCorrectionSchema = z
  .object({
    variantId: z.uuid('Identificador inválido').nullable(),
    level: z.enum(['EXACT', 'POSSIBLE']).optional(),
    reason: reasonSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.variantId !== null && value.level === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['level'],
        message: 'El nivel es obligatorio al asociar una variante',
      });
    }
    if (value.variantId === null && value.level !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['level'],
        message: 'Una publicación sin canónico no tiene nivel',
      });
    }
  });

export const normalizationCorrectionSchema = z
  .object({
    unitsPerPack: z.number().int().min(1).max(1_000_000).optional(),
    packType: z.string().trim().min(1).max(60).optional(),
    unitType: z.string().trim().min(1).max(60).optional(),
    content: z
      .object({
        amount: z.string().regex(/^\d+(\.\d+)?$/, 'Use un decimal con punto'),
        unit: z.enum(['G', 'ML', 'MM', 'UNIT']),
      })
      .optional(),
    brandSlug: z.string().trim().min(1).max(80).optional(),
    resolves: z
      .array(
        z.enum([
          'UNKNOWN_PACK_SIZE',
          'AMBIGUOUS_PRESENTATION',
          'AMBIGUOUS_PRICE',
        ]),
      )
      .max(3)
      .optional(),
    reason: reasonSchema,
  })
  .strict();

export const revertSchema = z
  .object({
    target: z.enum(['LINK', 'NORMALIZATION']),
    reason: reasonSchema,
  })
  .strict();

export const reportSchema = z
  .object({
    comment: z
      .string()
      .max(1000, 'El comentario no puede superar los 1000 caracteres')
      .optional(),
  })
  .strict();
