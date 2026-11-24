import { readFile } from 'node:fs/promises';
import type { PrismaClient } from '@dentsupply/db';
import { z } from 'zod';
import { foldKey } from '../domain/fold.js';

const brandSchema = z.object({
  slug: z
    .string()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'slug must be lowercase kebab-case'),
  name: z.string().trim().min(1).max(120),
  aliases: z.array(z.string().trim().min(1).max(120)).default([]),
});

export const brandDictionaryFileSchema = z
  .object({
    version: z.literal(1),
    brands: z.array(brandSchema),
  })
  .superRefine((file, ctx) => {
    const slugs = new Set<string>();
    const owners = new Map<string, string>();
    file.brands.forEach((brand, index) => {
      if (slugs.has(brand.slug)) {
        ctx.addIssue({
          code: 'custom',
          path: ['brands', index, 'slug'],
          message: `duplicate slug "${brand.slug}"`,
        });
      }
      slugs.add(brand.slug);
      for (const text of [brand.name, ...brand.aliases]) {
        const key = foldKey(text);
        const owner = owners.get(key);
        if (owner !== undefined && owner !== brand.slug) {
          ctx.addIssue({
            code: 'custom',
            path: ['brands', index],
            message: `"${text}" collides with brand "${owner}" once case and accents are ignored`,
          });
        }
        owners.set(key, brand.slug);
      }
    });
  });

export type BrandDictionaryFile = z.infer<typeof brandDictionaryFileSchema>;

export function parseBrandDictionaryFile(content: string): BrandDictionaryFile {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw new Error('Brand dictionary is not valid JSON');
  }
  const result = brandDictionaryFileSchema.safeParse(json);
  if (!result.success) {
    const detail = result.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid brand dictionary: ${detail}`);
  }
  return result.data;
}

export interface BrandLoadResult {
  brands: number;
  aliases: number;
  aliasesRemoved: number;
}

/**
 * Idempotent loader: brings the brands and aliases of the file into the
 * database. Brands missing from the file are left alone (publications may
 * reference them). Run a renormalization afterwards to apply the changes.
 */
export async function loadBrandDictionary(
  prisma: PrismaClient,
  file: BrandDictionaryFile,
): Promise<BrandLoadResult> {
  return prisma.$transaction(async (tx) => {
    let aliases = 0;
    let aliasesRemoved = 0;
    for (const brand of file.brands) {
      const row = await tx.brand.upsert({
        where: { slug: brand.slug },
        create: { slug: brand.slug, name: brand.name },
        update: { name: brand.name },
      });
      const wanted = new Map(
        [...new Set(brand.aliases)].map(
          (alias) => [foldKey(alias), alias] as const,
        ),
      );
      const removed = await tx.brandAlias.deleteMany({
        where: { brandId: row.id, aliasKey: { notIn: [...wanted.keys()] } },
      });
      aliasesRemoved += removed.count;
      for (const [aliasKey, alias] of wanted) {
        await tx.brandAlias.upsert({
          where: { aliasKey },
          create: { brandId: row.id, alias, aliasKey },
          update: { brandId: row.id, alias },
        });
        aliases += 1;
      }
    }
    return { brands: file.brands.length, aliases, aliasesRemoved };
  });
}

export async function loadBrandDictionaryFromPath(
  prisma: PrismaClient,
  path: string,
): Promise<BrandLoadResult> {
  return loadBrandDictionary(
    prisma,
    parseBrandDictionaryFile(await readFile(path, 'utf8')),
  );
}
