import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { CanonicalLoadError, type CanonicalFile } from '../src/index.js';
import {
  createHarness,
  createSource,
  fileItem,
  repoCanonicalFile,
  resetDatabase,
  seedCanonical,
  type Harness,
} from './support/harness.js';

const h: Harness = createHarness();
beforeEach(() => resetDatabase(h.prisma));
afterAll(() => h.close());

const clone = (): CanonicalFile => structuredClone(repoCanonicalFile());
const canonicalAudit = () =>
  h.prisma.auditEvent.findMany({
    where: { action: { startsWith: 'catalog.canonical.' } },
    orderBy: { createdAt: 'asc' },
  });
const counts = async () => ({
  categories: await h.prisma.canonicalCategory.count(),
  products: await h.prisma.canonicalProduct.count(),
  variants: await h.prisma.canonicalVariant.count(),
  identifiers: await h.prisma.variantIdentifier.count(),
});

describe('HU-026 Catálogo canónico curado', () => {
  it('crea categorías, productos y variantes desde el archivo versionado y audita cada cambio', async () => {
    await seedCanonical(h);
    const file = repoCanonicalFile();
    expect(await counts()).toEqual({
      categories: file.categories.length,
      products: file.products.length,
      variants: file.products.flatMap((p) => p.variants).length,
      identifiers: file.products
        .flatMap((p) => p.variants)
        .reduce(
          (n, v) =>
            n +
            v.identifiers.gtin.length +
            v.identifiers.manufacturerCodes.length,
          0,
        ),
    });
    const audit = await canonicalAudit();
    const created = audit.filter((e) => e.action.endsWith('_created'));
    expect(created).toHaveLength(
      file.categories.length +
        file.products.length +
        file.products.flatMap((p) => p.variants).length,
    );
    expect(audit.every((e) => e.result === 'success')).toBe(true);
    expect(audit[0]?.metadata).toMatchObject({ operator: 'cli' });
    expect((audit[0]!.metadata as { fileHash: string }).fileHash).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });

  it('cargar dos veces el mismo archivo es idempotente: nada cambia ni se audita', async () => {
    await seedCanonical(h);
    const before = {
      counts: await counts(),
      audit: (await canonicalAudit()).length,
    };
    const ids = await h.prisma.canonicalVariant.findMany({
      select: { id: true },
      orderBy: { key: 'asc' },
    });
    const again = await h.loader.load(repoCanonicalFile());
    expect(again.changed).toBe(false);
    expect(again.variants).toMatchObject({
      created: 0,
      updated: 0,
      deactivated: 0,
      reactivated: 0,
    });
    expect(again.identifiers).toEqual({ added: 0, removed: 0 });
    expect(await counts()).toEqual(before.counts);
    expect((await canonicalAudit()).length).toBe(before.audit);
    expect(
      await h.prisma.canonicalVariant.findMany({
        select: { id: true },
        orderBy: { key: 'asc' },
      }),
    ).toEqual(ids);
  });

  it('actualiza lo que cambió en el archivo y audita el antes y el después', async () => {
    await seedCanonical(h);
    const file = clone();
    const product = file.products.find((p) => p.key === 'resina-ejemplo-flow')!;
    product.name = 'Resina Ejemplo Flow (renombrada)';
    product.variants[0]!.identifiers.gtin = []; // remove a GTIN
    const result = await h.loader.load(file, 'tester');
    expect(result.products.updated).toBe(1);
    expect(result.identifiers).toEqual({ added: 0, removed: 1 });
    const updated = (await canonicalAudit()).find((e) =>
      e.action.endsWith('product_updated'),
    )!;
    expect(updated.metadata).toMatchObject({
      operator: 'tester',
      key: 'resina-ejemplo-flow',
      before: { name: 'Resina Ejemplo Flow' },
      after: { name: 'Resina Ejemplo Flow (renombrada)' },
    });
    expect(
      (await canonicalAudit()).some((e) =>
        e.action.endsWith('identifiers_removed'),
      ),
    ).toBe(true);
  });

  it('lo que sale del archivo se desactiva y se informa, nunca se borra; al volver se reactiva', async () => {
    await seedCanonical(h);
    const before = await counts();
    const file = clone();
    file.products = file.products.filter((p) => p.key !== 'resina-otra-linea');
    const result = await h.loader.load(file);
    expect(result.deactivatedKeys).toEqual({
      categories: [],
      products: ['resina-otra-linea'],
      variants: ['resina-otra-linea-a2-4g'],
    });
    expect(await counts()).toEqual(before);
    const variant = await h.prisma.canonicalVariant.findUniqueOrThrow({
      where: { key: 'resina-otra-linea-a2-4g' },
    });
    expect(variant.active).toBe(false);
    expect((await canonicalAudit()).map((e) => e.action)).toEqual(
      expect.arrayContaining([
        'catalog.canonical.product_deactivated',
        'catalog.canonical.variant_deactivated',
      ]),
    );

    const back = await h.loader.load(repoCanonicalFile());
    expect(back.products.reactivated).toBe(1);
    expect(back.variants.reactivated).toBe(1);
    expect(
      (
        await h.prisma.canonicalVariant.findUniqueOrThrow({
          where: { key: 'resina-otra-linea-a2-4g' },
        })
      ).active,
    ).toBe(true);
  });

  it('un identificador puede pasar de una variante a otra en la misma carga', async () => {
    await seedCanonical(h);
    const file = clone();
    const variants = file.products.find(
      (p) => p.key === 'resina-ejemplo-flow',
    )!.variants;
    const a1 = variants.find((v) => v.key === 'resina-ejemplo-flow-a1-4g')!;
    const a3 = variants.find((v) => v.key === 'resina-ejemplo-flow-a3-4g')!;
    [a1.identifiers.gtin, a3.identifiers.gtin] = [
      a3.identifiers.gtin,
      a1.identifiers.gtin,
    ];
    const result = await h.loader.load(file);
    expect(result.identifiers).toEqual({ added: 2, removed: 2 });
  });

  it('una marca desconocida detiene la carga completa sin cambiar nada', async () => {
    await seedCanonical(h);
    const before = await counts();
    const file = clone();
    file.products[0]!.brand = 'marca-que-no-existe';
    file.products[0]!.name = 'Cambio que no debe aplicarse';
    await expect(h.loader.load(file)).rejects.toThrow(CanonicalLoadError);
    expect(await counts()).toEqual(before);
    expect(
      (
        await h.prisma.canonicalProduct.findUniqueOrThrow({
          where: { key: file.products[0]!.key },
        })
      ).name,
    ).not.toBe('Cambio que no debe aplicarse');
  });

  it('el matching nunca crea productos ni variantes canónicos', async () => {
    await seedCanonical(h);
    const { sourceId } = await createSource(h.prisma);
    await h.sync(sourceId, [
      fileItem({
        id: 'x1',
        title: 'Producto totalmente desconocido x 10',
        brand: 'Marca Rara',
      }),
      fileItem({ id: 'x2', title: 'Resina Ejemplo Flow A2 jeringa 4 g' }),
    ]);
    const before = await counts();
    await h.matching.matchAll();
    expect(await counts()).toEqual(before);
  });
});
