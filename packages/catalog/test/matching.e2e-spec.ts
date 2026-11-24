import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ALTERNATIVE_WARNING_KEY,
  MATCHING_RULES_VERSION,
} from '../src/index.js';
import {
  createHarness,
  createSource,
  fileItem,
  publicationIdByExternalId,
  resetDatabase,
  seedCanonical,
  type Harness,
  type RawFileItem,
} from './support/harness.js';

const h: Harness = createHarness();
let sourceId: string;
let variants: Record<string, string>;

beforeEach(async () => {
  await resetDatabase(h.prisma);
  h.clock.set('2026-11-23T12:00:00.000Z');
  variants = await seedCanonical(h);
  ({ sourceId } = await createSource(h.prisma));
});
afterAll(() => h.close());

/** Imports one publication and runs matching; returns its id. */
async function importAndMatch(
  id: string,
  overrides: RawFileItem = {},
): Promise<string> {
  // Partial runs never mark the other publications of the source as missing.
  await h.sync(
    sourceId,
    [fileItem({ id, brand: 'Marca Ejemplo A', ...overrides })],
    { complete: false },
  );
  await h.matching.matchAll();
  return publicationIdByExternalId(h.prisma, id);
}

const links = (publicationId: string) =>
  h.prisma.publicationMatchLink.findMany({
    where: { publicationId },
    include: { variant: { select: { key: true } } },
    orderBy: { validFrom: 'asc' },
  });
const current = async (publicationId: string) =>
  (await links(publicationId)).filter((l) => l.validTo === null);
const state = (publicationId: string) =>
  h.prisma.publicationMatchState.findUniqueOrThrow({
    where: { publicationId },
  });

describe('HU-026 Relación con evidencia', () => {
  it('guarda nivel, campos coincidentes con sus valores y la versión de las reglas', async () => {
    const id = await importAndMatch('p1', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    const [link] = await current(id);
    expect(link).toMatchObject({
      variant: { key: 'resina-ejemplo-flow-a2-4g' },
      level: 'EXACT',
      origin: 'AUTO',
      rulesVersion: MATCHING_RULES_VERSION,
      validFrom: new Date('2026-11-23T12:00:00.000Z'),
      validTo: null,
    });
    expect(link!.evidence).toMatchObject({
      rule: 'ATTRIBUTES_COMPLETE',
      unconfirmed: [],
      rulesVersion: MATCHING_RULES_VERSION,
    });
    const fields = (
      link!.evidence as {
        matchedFields: { field: string; publicationValue: string }[];
      }
    ).matchedFields;
    expect(fields.map((f) => f.field)).toEqual([
      'brand',
      'productLine',
      'attribute:contentPerUnit',
      'attribute:shade',
    ]);
    expect(
      fields.find((f) => f.field === 'attribute:shade')?.publicationValue,
    ).toBe('A2');
  });
});

describe('HU-026 Variante como identidad clínica', () => {
  it('el mismo producto con distinto tamaño de envase se asocia a la misma variante y conserva su envase', async () => {
    await h.sync(sourceId, [
      fileItem({
        id: 'a',
        brand: 'Marca Ejemplo A',
        title: 'Resina Ejemplo Flow A2 jeringa 4 g',
      }),
      fileItem({
        id: 'b',
        brand: 'Marca Ejemplo A',
        title: 'Resina Ejemplo Flow A2 caja 10 jeringas 4 g',
      }),
    ]);
    await h.matching.matchAll();
    const a = await publicationIdByExternalId(h.prisma, 'a');
    const b = await publicationIdByExternalId(h.prisma, 'b');
    expect((await current(a))[0]?.variantId).toBe(
      variants['resina-ejemplo-flow-a2-4g'],
    );
    expect((await current(b))[0]?.variantId).toBe(
      variants['resina-ejemplo-flow-a2-4g'],
    );
    const packs = await h.prisma.publication.findMany({
      where: { id: { in: [a, b] } },
      select: { externalId: true, unitsPerPack: true },
      orderBy: { externalId: 'asc' },
    });
    expect(packs[0]?.unitsPerPack).not.toBe(packs[1]?.unitsPerPack);
    expect(packs[1]?.unitsPerPack).toBe(10);
  });
});

describe('HU-026 Atributo clínico distinto', () => {
  it('tono, contenido o concentración distintos quedan en variantes distintas', async () => {
    const a2 = await importAndMatch('t2', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    const a3 = await importAndMatch('t3', {
      title: 'Resina Ejemplo Flow A3 jeringa 4 g',
    });
    const big = await importAndMatch('t4', {
      title: 'Resina Ejemplo Flow A2 pote 20 g',
    });
    const an2 = await importAndMatch('t5', {
      title: 'Anestesia Ejemplo 2% caja 50 carpules 1,8 ml',
    });
    const an4 = await importAndMatch('t6', {
      title: 'Anestesia Ejemplo 4% caja 50 carpules 1,8 ml',
    });
    const keys = await Promise.all(
      [a2, a3, big, an2, an4].map(
        async (id) => (await current(id))[0]?.variant?.key,
      ),
    );
    expect(keys).toEqual([
      'resina-ejemplo-flow-a2-4g',
      'resina-ejemplo-flow-a3-4g',
      'resina-ejemplo-flow-a2-20g',
      'anestesia-ejemplo-2-18ml',
      'anestesia-ejemplo-4-18ml',
    ]);
  });
});

describe('HU-026 Una sola variante por publicación', () => {
  it('relacionarla con otra cierra la relación anterior y la conserva en el historial', async () => {
    const id = await importAndMatch('r1', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    h.clock.advanceMinutes(30);
    // The source corrects the title: the publication now declares shade A3.
    await h.sync(sourceId, [
      fileItem({
        id: 'r1',
        brand: 'Marca Ejemplo A',
        title: 'Resina Ejemplo Flow A3 jeringa 4 g',
      }),
    ]);
    await h.matching.matchAll();

    const history = await links(id);
    expect(history.map((l) => l.variant?.key)).toEqual([
      'resina-ejemplo-flow-a2-4g',
      'resina-ejemplo-flow-a3-4g',
    ]);
    expect(history[0]?.validTo).toEqual(new Date('2026-11-23T12:30:00.000Z'));
    expect(history[1]).toMatchObject({
      validFrom: new Date('2026-11-23T12:30:00.000Z'),
      validTo: null,
    });
    expect(await current(id)).toHaveLength(1);
  });

  it('si la publicación deja de coincidir con cualquier variante la relación se cierra y queda sin clasificar', async () => {
    const id = await importAndMatch('r2', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    h.clock.advanceMinutes(5);
    await h.sync(sourceId, [
      fileItem({
        id: 'r2',
        brand: 'Marca Ejemplo A',
        title: 'Otro producto cualquiera',
      }),
    ]);
    const summary = await h.matching.matchAll();
    expect(summary).toMatchObject({ closed: 1, unclassified: 1 });
    expect(await current(id)).toHaveLength(0);
    expect((await links(id))[0]?.validTo).not.toBeNull();
    expect((await state(id)).outcome).toBe('UNCLASSIFIED');
  });

  it('el índice único parcial impide dos relaciones vigentes para una publicación', async () => {
    const id = await importAndMatch('r3', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    const attempt = () =>
      h.prisma.publicationMatchLink.create({
        data: {
          publicationId: id,
          variantId: variants['resina-ejemplo-flow-a3-4g']!,
          level: 'POSSIBLE',
          origin: 'AUTO',
          evidence: {},
          rulesVersion: 'x',
          validFrom: new Date(),
        },
      });
    await expect(attempt()).rejects.toThrow(
      /Unique constraint|publication_match_links_one_current/,
    );
    // Even a burst of concurrent inserts leaves exactly one current link.
    await h.prisma.publicationMatchLink.updateMany({
      where: { publicationId: id },
      data: { validTo: new Date() },
    });
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, attempt),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await current(id)).toHaveLength(1);
  });

  it('dos corridas de matching simultáneas no producen dos relaciones vigentes ni duplican el historial', async () => {
    await h.sync(
      sourceId,
      Array.from({ length: 12 }, (_, i) =>
        fileItem({
          id: `c${i}`,
          brand: 'Marca Ejemplo A',
          title: 'Resina Ejemplo Flow A2 jeringa 4 g',
        }),
      ),
    );
    const runs = await Promise.all([
      h.matching.matchAll(),
      h.matching.matchAll(),
      h.matching.matchAll(),
    ]);
    expect(runs.reduce((n, r) => n + r.linked, 0)).toBe(12);
    expect(runs.reduce((n, r) => n + r.unchanged, 0)).toBe(24);
    const all = await h.prisma.publicationMatchLink.findMany();
    expect(all).toHaveLength(12);
    expect(all.every((l) => l.validTo === null)).toBe(true);
  });

  it('el matching es idempotente: repetirlo no cambia nada', async () => {
    const id = await importAndMatch('i1', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    const before = await links(id);
    h.clock.advanceMinutes(60);
    const again = await h.matching.matchAll();
    expect(again).toMatchObject({ linked: 0, unchanged: 1, closed: 0 });
    expect(await links(id)).toEqual(before);
  });

  it('el matching de una sincronización alcanza solo a las publicaciones de su fuente', async () => {
    const other = await createSource(h.prisma, { name: 'Otra fuente' });
    await h.sync(sourceId, [
      fileItem({
        id: 's1',
        brand: 'Marca Ejemplo A',
        title: 'Resina Ejemplo Flow A2 jeringa 4 g',
      }),
    ]);
    await h.sync(other.sourceId, [
      fileItem({
        id: 's2',
        brand: 'Marca Ejemplo A',
        title: 'Resina Ejemplo Flow A2 jeringa 4 g',
      }),
    ]);
    const summary = await h.matching.matchSource(sourceId);
    expect(summary.evaluated).toBe(1);
    expect(await h.prisma.publicationMatchLink.count()).toBe(1);
  });
});

describe('HU-026 Publicación sin canónico', () => {
  it('queda sin clasificar, sin crear un canónico, sin nivel y sigue activa para las búsquedas', async () => {
    const variantsBefore = await h.prisma.canonicalVariant.count();
    const id = await importAndMatch('u1', {
      title: 'Producto sin equivalente x 10',
      brand: 'Marca Rara',
    });
    expect(await links(id)).toHaveLength(0);
    expect((await state(id)).outcome).toBe('UNCLASSIFIED');
    expect(await h.prisma.canonicalVariant.count()).toBe(variantsBefore);
    const publication = await h.prisma.publication.findUniqueOrThrow({
      where: { id },
    });
    expect(publication.status).toBe('ACTIVE');
  });

  it('las publicaciones inválidas no se clasifican', async () => {
    await h.sync(sourceId, [
      fileItem({
        id: 'bad',
        title: null as unknown as string,
        brand: 'Marca Ejemplo A',
      }),
    ]);
    const summary = await h.matching.matchAll();
    expect(summary.evaluated).toBe(0);
  });
});

describe('HU-027 EXACT por identificador fuerte', () => {
  it('un GTIN coincidente sin contradicciones es EXACT y la evidencia indica el identificador', async () => {
    const id = await importAndMatch('g1', {
      title: 'Producto con otro nombre',
      brand: undefined,
      gtin: '7800000000016',
    });
    const [link] = await current(id);
    expect(link).toMatchObject({
      level: 'EXACT',
      variant: { key: 'resina-ejemplo-flow-a2-4g' },
    });
    expect(link!.evidence).toMatchObject({ rule: 'IDENTIFIER_GTIN' });
    expect(
      (
        link!.evidence as {
          matchedFields: { field: string; publicationValue: string }[];
        }
      ).matchedFields[0],
    ).toEqual({
      field: 'gtin',
      publicationValue: '07800000000016',
      variantValue: '07800000000016',
    });
  });

  it('el código de fabricante más la marca normalizada coincidente es EXACT', async () => {
    const id = await importAndMatch('g2', {
      title: 'Sin datos clínicos',
      manufacturerCode: 'ej flow a2',
    });
    expect((await current(id))[0]).toMatchObject({
      level: 'EXACT',
      variant: { key: 'resina-ejemplo-flow-a2-4g' },
      evidence: expect.objectContaining({
        rule: 'IDENTIFIER_MANUFACTURER_CODE',
      }),
    });
  });
});

describe('HU-027 EXACT por atributos completos', () => {
  it('marca, línea y todos los atributos declarados es EXACT y lista los atributos comparados', async () => {
    const id = await importAndMatch('e1', {
      title: 'Resina Ejemplo Flow A1 jeringa 4 g',
    });
    const [link] = await current(id);
    expect(link).toMatchObject({
      level: 'EXACT',
      variant: { key: 'resina-ejemplo-flow-a1-4g' },
    });
    const names = (
      link!.evidence as { matchedFields: { field: string }[] }
    ).matchedFields.map((f) => f.field);
    expect(names).toEqual(
      expect.arrayContaining(['attribute:shade', 'attribute:contentPerUnit']),
    );
  });
});

describe('HU-027 POSSIBLE por atributos sin confirmar', () => {
  it('sin el contenido por unidad es POSSIBLE e indica qué atributo no se pudo confirmar', async () => {
    const id = await importAndMatch('po1', { title: 'Resina Ejemplo Flow A3' });
    const [link] = await current(id);
    expect(link).toMatchObject({
      level: 'POSSIBLE',
      variant: { key: 'resina-ejemplo-flow-a3-4g' },
    });
    expect(link!.evidence).toMatchObject({
      rule: 'ATTRIBUTES_PARTIAL',
      unconfirmed: ['contentPerUnit'],
    });
  });
});

describe('HU-027 ALTERNATIVE por categoría', () => {
  it('las alternativas son variantes de otros productos de la misma categoría funcional, con la advertencia de no equivalencia', async () => {
    const other = await importAndMatch('alt1', {
      title: 'Resina Otra Línea A2 jeringa 4 g',
      brand: 'Marca Ejemplo B',
    });
    expect((await current(other))[0]?.variant?.key).toBe(
      'resina-otra-linea-a2-4g',
    );
    // A publication of the searched variant itself and one of another category.
    await importAndMatch('alt2', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    await importAndMatch('alt3', {
      title: 'Anestesia Ejemplo 2% caja 50 carpules 1,8 ml',
    });

    const result = await h.alternatives.alternativesFor(
      variants['resina-ejemplo-flow-a2-4g']!,
    );
    expect(result).toMatchObject({
      category: { key: 'resina-compuesta' },
      warningKey: ALTERNATIVE_WARNING_KEY,
    });
    expect(result!.alternatives.map((a) => a.variant.key)).toEqual([
      'resina-otra-linea-a2-4g',
    ]);
    expect(result!.alternatives[0]).toMatchObject({
      level: 'ALTERNATIVE',
      warningKey: ALTERNATIVE_WARNING_KEY,
      product: { brand: { slug: 'marca-ejemplo-b' } },
      publications: [{ publicationId: other, linkLevel: 'EXACT' }],
    });
  });

  it('una categoría sin otros productos no tiene alternativas, aunque el texto de otras publicaciones se parezca', async () => {
    await importAndMatch('alt4', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    await importAndMatch('alt5', {
      title: 'Anestesia Ejemplo 2% caja 50 carpules 1,8 ml',
    });
    const result = await h.alternatives.alternativesFor(
      variants['anestesia-ejemplo-2-18ml']!,
    );
    // The 4% variant belongs to the SAME product: it is another variant, not an alternative.
    expect(result!.alternatives).toEqual([]);
  });

  it('una variante inexistente o desactivada no tiene alternativas', async () => {
    expect(
      await h.alternatives.alternativesFor(
        '3f1c1f3e-8c4e-4d5b-9d0e-0a1b2c3d4e5f',
      ),
    ).toBeNull();
  });
});

describe('HU-027 Contradicción descarta', () => {
  it('un tono distinto no es EXACT ni POSSIBLE de esa variante', async () => {
    const id = await importAndMatch('co1', {
      title: 'Resina Ejemplo Flow A1 jeringa 4 g',
    });
    const key = (await current(id))[0]?.variant?.key;
    expect(key).toBe('resina-ejemplo-flow-a1-4g');
    expect(key).not.toBe('resina-ejemplo-flow-a2-4g');
  });

  it('si solo existe la variante contradicha la publicación queda sin clasificar', async () => {
    const id = await importAndMatch('co2', {
      title: 'Resina Ejemplo Flow A3 jeringa 20 g',
    });
    expect(await current(id)).toHaveLength(0);
    const detail = (await state(id)).detail as {
      candidates: { variantKey: string; contradictions: unknown[] }[];
    };
    expect(detail.candidates.length).toBeGreaterThan(0);
    expect(detail.candidates.every((c) => c.contradictions.length > 0)).toBe(
      true,
    );
  });
});

describe('HU-027 Identificador en conflicto', () => {
  it.each([
    [
      'la marca contradice',
      { title: 'Producto', brand: 'Marca Ejemplo B', gtin: '7800000000016' },
    ],
    [
      'un atributo declarado contradice',
      { title: 'Resina Ejemplo Flow A3 jeringa 4 g', gtin: '7800000000016' },
    ],
  ])(
    '%s: no se relaciona y queda señalada para revisión',
    async (_name, overrides) => {
      const id = await importAndMatch('ic', overrides);
      expect(await links(id)).toHaveLength(0);
      const s = await state(id);
      expect(s).toMatchObject({
        outcome: 'REVIEW',
        reasons: ['IDENTIFIER_CONFLICT'],
      });
      expect(
        (s.detail as { candidates: { variantKey: string }[] }).candidates[0]
          ?.variantKey,
      ).toBe('resina-ejemplo-flow-a2-4g');
    },
  );
});

describe('HU-027 Empate entre candidatas', () => {
  it('cumple las mismas reglas para más de una variante: no se relaciona con ninguna y queda en revisión', async () => {
    const id = await importAndMatch('tie', {
      title: 'Resina Ejemplo Flow A2 jeringa',
    });
    expect(await links(id)).toHaveLength(0);
    const s = await state(id);
    expect(s).toMatchObject({ outcome: 'REVIEW', reasons: ['TIE'] });
    expect(
      (s.detail as { candidates: { variantKey: string }[] }).candidates.map(
        (c) => c.variantKey,
      ),
    ).toEqual(['resina-ejemplo-flow-a2-20g', 'resina-ejemplo-flow-a2-4g']);
  });

  it('al resolverse el empate con más datos de la fuente, el motivo de revisión desaparece', async () => {
    const id = await importAndMatch('tie2', {
      title: 'Resina Ejemplo Flow A2 jeringa',
    });
    expect((await state(id)).reasons).toEqual(['TIE']);
    await h.sync(sourceId, [
      fileItem({
        id: 'tie2',
        brand: 'Marca Ejemplo A',
        title: 'Resina Ejemplo Flow A2 jeringa 20 g',
      }),
    ]);
    await h.matching.matchAll();
    expect(await state(id)).toMatchObject({ outcome: 'LINKED', reasons: [] });
    expect((await current(id))[0]?.variant?.key).toBe(
      'resina-ejemplo-flow-a2-20g',
    );
  });
});

describe('HU-027 Neutralidad', () => {
  it('dos publicaciones con los mismos datos de un proveedor asociado de pago y de uno externo obtienen el mismo nivel y evidencia', async () => {
    const paid = await createSource(h.prisma, {
      supplierKind: 'ASSOCIATE',
      name: 'Fuente de pago',
    });
    const external = await createSource(h.prisma, {
      supplierKind: 'EXTERNAL',
      name: 'Fuente externa',
    });
    const same = {
      brand: 'Marca Ejemplo A',
      title: 'Resina Ejemplo Flow A3',
      gtin: undefined,
    };
    await h.sync(paid.sourceId, [fileItem({ id: 'n1', ...same })]);
    await h.sync(external.sourceId, [fileItem({ id: 'n1', ...same })]);
    await h.matching.matchAll();
    const rows = await h.prisma.publication.findMany({
      include: { matchLinks: true, supplier: true },
      orderBy: { supplier: { kind: 'asc' } },
    });
    expect(rows.map((r) => r.supplier.kind)).toEqual(['ASSOCIATE', 'EXTERNAL']);
    const [a, b] = rows.map((r) => r.matchLinks[0]!);
    expect(a!.level).toBe('POSSIBLE');
    expect(b!.level).toBe(a!.level);
    expect(b!.variantId).toBe(a!.variantId);
    expect(b!.evidence).toEqual(a!.evidence);
  });
});

describe('HU-026 el matching se vuelve a ejecutar tras cargar el catálogo canónico', () => {
  it('una variante desactivada cierra las relaciones que apuntaban a ella', async () => {
    const id = await importAndMatch('d1', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    expect(await current(id)).toHaveLength(1);
    const file = (await import('./support/harness.js')).repoCanonicalFile();
    file.products = file.products.map((p) => ({
      ...p,
      variants: p.variants.filter((v) => v.key !== 'resina-ejemplo-flow-a2-4g'),
    }));
    await h.loader.load(file);
    const summary = await h.matching.matchAll();
    expect(summary.closed).toBeGreaterThanOrEqual(1);
    // The remaining A2 variant (20 g) now only POSSIBLY fits? No: 4 g contradicts it.
    expect(await current(id)).toHaveLength(0);
    expect((await links(id))[0]?.validTo).not.toBeNull();
  });
});
