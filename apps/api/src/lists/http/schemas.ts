import { z } from 'zod';
import {
  MAX_BRAND_LENGTH,
  MAX_CODE_LENGTH,
  MAX_LIST_NAME_LENGTH,
  MAX_PASTED_CHARS,
} from '@dentsupply/ingestion';

const text = (max: number, label: string) =>
  z
    .string({ error: 'Debe ser texto' })
    .max(max, `${label} no puede superar los ${max} caracteres`);

export const listNameSchema = z
  .string({ error: 'Debe ser texto' })
  .trim()
  .min(1, 'El nombre no puede estar vacío')
  .max(
    MAX_LIST_NAME_LENGTH,
    `El nombre no puede superar los ${MAX_LIST_NAME_LENGTH} caracteres`,
  );

export const uploadFieldsSchema = z.object({ name: listNameSchema.optional() });

/** Pasted text is validated by the service (HU-016), which owns its limits. */
export const pastedTextSchema = z
  .object({
    text: z
      .string({ error: 'El texto es obligatorio' })
      .max(MAX_PASTED_CHARS * 4, 'El texto es demasiado largo'),
    name: listNameSchema.optional(),
  })
  .strict();

export const renameSchema = z.object({ name: listNameSchema }).strict();

export const reprocessSchema = z
  .object({ confirmReplace: z.boolean().optional() })
  .strict();

const quantity = z.union([z.number(), z.string()]);

const itemFields = {
  description: text(5000, 'La descripción').optional(),
  quantity: quantity.optional(),
  unit: text(200, 'La unidad').nullable().optional(),
  brand: text(MAX_BRAND_LENGTH * 4, 'La marca')
    .nullable()
    .optional(),
  code: text(MAX_CODE_LENGTH * 4, 'El código')
    .nullable()
    .optional(),
};

export const addItemSchema = z.object(itemFields).strict();

export const updateItemSchema = z
  .object({
    version: z.number().int().min(1, 'Versión inválida'),
    ...itemFields,
  })
  .strict();

export const optionalVersionSchema = z
  .object({ version: z.number().int().min(1).optional() })
  .strict();

export const versionQuerySchema = z.object({
  version: z.coerce.number().int().min(1).optional(),
});

export const listQuerySchema = z.object({
  filter: z.enum(['needs_review']).optional(),
});

export const versionNumberSchema = z.coerce.number().int().min(1).max(100_000);
