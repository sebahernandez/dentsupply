import { z } from 'zod';
import { QUERY_MAX_LENGTH, usefulCharCount } from '../domain/query.js';

const REQUIRED = 'Este campo es obligatorio';
const ATTRIBUTE_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

/**
 * HU-001/HU-003: 2 to 200 characters, at least 2 of them useful (letters or
 * digits). The text is trimmed before it is measured.
 */
export const queryTextSchema = z
  .string({
    error: (issue) => (issue.input === undefined ? REQUIRED : 'Debe ser texto'),
  })
  .trim()
  .max(
    QUERY_MAX_LENGTH,
    `La consulta no puede superar los ${QUERY_MAX_LENGTH} caracteres`,
  )
  .refine(
    (text) => usefulCharCount(text) >= 2,
    'La consulta debe tener al menos 2 caracteres útiles',
  );

export const filtersSchema = z
  .object({
    brand: z.string().trim().min(1).max(80).optional(),
    attributes: z
      .record(
        z.string().regex(ATTRIBUTE_KEY, 'Atributo inválido'),
        z.string().trim().min(1).max(60),
      )
      .refine(
        (record) => Object.keys(record).length <= 10,
        'Demasiados filtros',
      )
      .optional(),
  })
  .strict();

export const searchBodySchema = z
  .object({
    query: queryTextSchema,
    filters: filtersSchema.optional(),
    page: z.number().int().min(1).max(1000).optional(),
  })
  .strict();
export type SearchBody = z.infer<typeof searchBodySchema>;

export const historyQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).optional(),
});
