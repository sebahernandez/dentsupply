import { z } from 'zod';

export const strategySchema = z.enum(['MIN_COST', 'MIN_SUPPLIERS']);

/** A version number, or the literal "draft" (never comparable, HU-043). */
export const versionOrDraftSchema = z.union([
  z.literal('draft'),
  z.coerce.number().int().min(1).max(100_000),
]);

export const approveSchema = z
  .object({ confirmNotEquivalent: z.boolean().optional() })
  .strict();

export const chooseVariantsSchema = z
  .object({
    variantIds: z
      .array(z.uuid({ error: 'Variante inválida' }))
      .min(1, 'Elige al menos una variante')
      .max(50, 'Demasiadas variantes'),
  })
  .strict();

export const startSelectionSchema = z
  .object({
    strategy: strategySchema,
    replaceExisting: z.boolean().optional(),
  })
  .strict();

const selectionVersion = z.number().int().min(1, 'Versión inválida');

/** `quantity` is accepted by the schema only to answer a clear 409 (HU-047). */
export const setItemSchema = z
  .object({
    version: selectionVersion,
    publicationId: z.uuid({ error: 'Oferta inválida' }).nullable(),
    quantity: z.unknown().optional(),
  })
  .strict();

export const versionOnlySchema = z
  .object({ version: selectionVersion })
  .strict();

export const generateDraftsSchema = z
  .object({ confirmRegenerate: z.boolean().optional() })
  .strict();

export const updateDraftSchema = z
  .object({
    subject: z.string({ error: 'Debe ser texto' }).max(998).optional(),
    body: z.string({ error: 'Debe ser texto' }).max(20_000).optional(),
  })
  .strict()
  .refine((value) => value.subject !== undefined || value.body !== undefined, {
    message: 'Indica el asunto o el cuerpo',
  });

export const openChannelSchema = z
  .object({
    channelId: z.uuid({ error: 'Canal inválido' }),
    withoutText: z.boolean().optional(),
  })
  .strict();
