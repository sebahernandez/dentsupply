import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ReviewError } from '../src/index.js';
import { CATALOG_E2E_DATABASE_URL } from './support/database-url.js';
import {
  createHarness,
  createSource,
  createUser,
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
let reviewer: { id: string; email: string };

beforeEach(async () => {
  await resetDatabase(h.prisma);
  h.clock.set('2026-11-23T12:00:00.000Z');
  variants = await seedCanonical(h);
  ({ sourceId } = await createSource(h.prisma));
  reviewer = await createUser(h.prisma, 'Revisora Catalogo');
});
afterAll(() => h.close());

async function importAndMatch(
  id: string,
  overrides: RawFileItem = {},
): Promise<string> {
  await h.sync(
    sourceId,
    [fileItem({ id, brand: 'Marca Ejemplo A', ...overrides })],
    { complete: false },
  );
  await h.matching.matchAll();
  return publicationIdByExternalId(h.prisma, id);
}

const currentLinks = (publicationId: string) =>
  h.prisma.publicationMatchLink.findMany({
    where: { publicationId, validTo: null },
    include: { variant: { select: { key: true } } },
  });
const reviewAudit = (action?: string) =>
  h.prisma.auditEvent.findMany({
    where: { action: action ?? { startsWith: 'catalog.review.' } },
    orderBy: { createdAt: 'asc' },
  });
const rejected = async (promise: Promise<unknown>, code: string) => {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ReviewError);
  expect((error as ReviewError).code).toBe(code);
};

describe('HU-029 Cola de revisión', () => {
  it('muestra cada publicación señalada con el motivo por el que fue señalada', async () => {
    const unknownPack = await importAndMatch('q1', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    const ambiguous = await importAndMatch('q2', {
      title: 'Caja x 50 carpules x 100',
    });
    const conflict = await importAndMatch('q3', {
      title: 'Producto',
      brand: 'Marca Ejemplo B',
      gtin: '7800000000016',
    });
    const tie = await importAndMatch('q4', {
      title: 'Resina Ejemplo Flow A2 jeringa 50 u',
    });
    await importAndMatch('q5', {
      title: 'Anestesia Ejemplo 2% caja 50 carpules 1,8 ml',
    }); // clean: not queued

    const queue = await h.review.listQueue({ limit: 50 });
    const byId = new Map(queue.items.map((i) => [i.publicationId, i]));
    const codes = (id: string) => byId.get(id)?.reasons.map((r) => r.code);
    expect(codes(unknownPack)).toEqual(['UNKNOWN_PACK_SIZE']);
    expect(codes(ambiguous)).toEqual(['AMBIGUOUS_PRESENTATION']);
    expect(codes(conflict)).toEqual(
      expect.arrayContaining(['IDENTIFIER_CONFLICT']),
    );
    expect(codes(tie)).toEqual(expect.arrayContaining(['TIE']));
    expect(byId.get(unknownPack)?.reasons[0]?.label).toBe('Envase desconocido');
    expect(queue.items.every((i) => i.reasons.length > 0)).toBe(true);
    expect(queue.items.map((i) => i.title)).not.toContain(
      'Anestesia Ejemplo 2% caja 50 carpules 1,8 ml',
    );
  });

  it('se pagina con un cursor estable sin repetir ni perder publicaciones', async () => {
    for (let i = 0; i < 5; i += 1) {
      h.clock.advanceMinutes(1);
      await importAndMatch(`pg${i}`, { title: 'Caja x 50 carpules x 100' });
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: Awaited<ReturnType<typeof h.review.listQueue>> =
        await h.review.listQueue({ limit: 2, cursor });
      seen.push(...page.items.map((i) => i.publicationId));
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(5);
  });

  it('las publicaciones inválidas no entran a la cola', async () => {
    await h.sync(
      sourceId,
      [fileItem({ id: 'inv', title: null as unknown as string })],
      { complete: false },
    );
    await h.matching.matchAll();
    expect((await h.review.listQueue()).items).toEqual([]);
  });
});

describe('HU-029 Oferta y marca en el detalle', () => {
  it('expone la oferta tal como la declara la fuente y la marca en forma legible', async () => {
    const complete = await importAndMatch('of1', {
      title: 'Anestesia Ejemplo 2% caja 50 carpules 1,8 ml',
      price: '12990',
      currency: 'CLP',
      priceIncludesTax: true,
      stock: 25,
    });
    const detail = await h.review.getPublication(complete);
    expect(detail.offer).toMatchObject({
      price: '12990',
      currency: 'CLP',
      taxStatus: 'INCLUDED',
      stockReported: '25',
      stockState: 'IN_STOCK',
      shipping: null,
    });
    expect(detail.normalization.brand).toEqual({
      automatic: 'marca-ejemplo-a',
      override: null,
      effective: 'marca-ejemplo-a',
    });

    const unknown = await importAndMatch('of2', {
      title: 'Caja x 50 carpules x 100',
      price: '12.990',
      priceIncludesTax: undefined,
      stock: undefined,
    });
    expect((await h.review.getPublication(unknown)).offer).toMatchObject({
      price: null,
      taxStatus: 'UNKNOWN',
      stockState: 'UNKNOWN',
      shipping: null,
    });
  });
});

describe('HU-029 Corregir una asociación', () => {
  it('asocia a una variante con un nivel y la auditoría registra quién, cuándo, el estado anterior, el nuevo y el motivo', async () => {
    const id = await importAndMatch('c1', {
      title: 'Resina Ejemplo Flow A2 jeringa',
    });
    expect(await currentLinks(id)).toHaveLength(0); // tie: nothing linked
    h.clock.set('2026-11-24T09:30:00.000Z');
    const detail = await h.review.setLink(reviewer.id, id, {
      variantId: variants['resina-ejemplo-flow-a2-4g']!,
      level: 'POSSIBLE',
      reason: '  La ficha del proveedor confirma 4 g  ',
    });

    const [link] = await currentLinks(id);
    expect(link).toMatchObject({
      origin: 'MANUAL',
      level: 'POSSIBLE',
      variant: { key: 'resina-ejemplo-flow-a2-4g' },
      reason: 'La ficha del proveedor confirma 4 g',
      decidedByUserId: reviewer.id,
      validFrom: new Date('2026-11-24T09:30:00.000Z'),
    });
    expect(detail.links[0]).toMatchObject({
      origin: 'MANUAL',
      decidedBy: { id: reviewer.id },
    });
    // The matching review reasons are cleared by the decision.
    expect(detail.matchState).toMatchObject({ outcome: 'LINKED', reasons: [] });
    expect(detail.reasons.map((r) => r.code)).not.toContain('TIE');

    const [event] = await reviewAudit('catalog.review.link_set');
    expect(event).toMatchObject({
      actorUserId: reviewer.id,
      targetType: 'publication',
      targetId: id,
      result: 'success',
    });
    expect(event!.createdAt).toBeInstanceOf(Date);
    expect(event!.metadata).toMatchObject({
      before: null,
      after: {
        variantKey: 'resina-ejemplo-flow-a2-4g',
        level: 'POSSIBLE',
        origin: 'MANUAL',
      },
      reason: 'La ficha del proveedor confirma 4 g',
    });
  });

  it('cambiar una asociación cierra la anterior y registra el estado previo en la auditoría', async () => {
    const id = await importAndMatch('c2', {
      title: 'Resina Ejemplo Flow A3 jeringa 4 g',
    });
    await h.review.setLink(reviewer.id, id, {
      variantId: variants['resina-ejemplo-flow-a1-4g']!,
      level: 'EXACT',
      reason: 'Corrección de tono',
    });
    const history = await h.prisma.publicationMatchLink.findMany({
      where: { publicationId: id },
      include: { variant: { select: { key: true } } },
      orderBy: { createdAt: 'asc' },
    });
    expect(
      history.map((l) => [l.origin, l.variant?.key, l.validTo === null]),
    ).toEqual([
      ['AUTO', 'resina-ejemplo-flow-a3-4g', false],
      ['MANUAL', 'resina-ejemplo-flow-a1-4g', true],
    ]);
    const [event] = await reviewAudit('catalog.review.link_set');
    expect(event!.metadata).toMatchObject({
      before: {
        variantKey: 'resina-ejemplo-flow-a3-4g',
        level: 'EXACT',
        origin: 'AUTO',
      },
      after: {
        variantKey: 'resina-ejemplo-flow-a1-4g',
        level: 'EXACT',
        origin: 'MANUAL',
      },
    });
  });

  it('la marca como sin canónico, con motivo, y queda sin variante ni nivel', async () => {
    const id = await importAndMatch('c3', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    const detail = await h.review.setLink(reviewer.id, id, {
      variantId: null,
      reason: 'No es una resina de esta línea',
    });
    const [link] = await currentLinks(id);
    expect(link).toMatchObject({
      origin: 'MANUAL',
      variantId: null,
      level: null,
    });
    expect(detail.links[0]).toMatchObject({ variant: null, level: null });
    expect(
      (await reviewAudit('catalog.review.link_set'))[0]!.metadata,
    ).toMatchObject({
      before: { variantKey: 'resina-ejemplo-flow-a2-4g', origin: 'AUTO' },
      after: { variantKey: null, level: null, origin: 'MANUAL' },
    });
  });

  it('el vínculo vigente va primero aunque comparta validFrom con el anterior', async () => {
    const id = await importAndMatch('c3-tie', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    await h.review.setLink(reviewer.id, id, {
      variantId: null,
      reason: 'No es una resina de esta línea',
    });
    // Force the tie that fast runners produce within one millisecond. The
    // closed link is rewritten last so that, on a tie, storage order alone
    // would return it first.
    const tie = new Date('2026-01-01T00:00:00.000Z');
    await h.prisma.publicationMatchLink.updateMany({
      where: { publicationId: id, validTo: null },
      data: { validFrom: tie },
    });
    await h.prisma.publicationMatchLink.updateMany({
      where: { publicationId: id, validTo: { not: null } },
      data: { validFrom: tie },
    });
    const detail = await h.review.getPublication(id);
    expect(detail.links).toHaveLength(2);
    expect(detail.links[0]).toMatchObject({
      validTo: null,
      variant: null,
      level: null,
    });
    expect(detail.links[1]!.validTo).not.toBeNull();
  });

  it('rechaza una variante inexistente o desactivada y una publicación inexistente', async () => {
    const id = await importAndMatch('c4', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    const ghost = '3f1c1f3e-8c4e-4d5b-9d0e-0a1b2c3d4e5f';
    await rejected(
      h.review.setLink(reviewer.id, id, {
        variantId: ghost,
        level: 'EXACT',
        reason: 'x',
      }),
      'VARIANT_NOT_FOUND',
    );
    await rejected(
      h.review.setLink(reviewer.id, ghost, {
        variantId: variants['resina-ejemplo-flow-a2-4g']!,
        level: 'EXACT',
        reason: 'x',
      }),
      'PUBLICATION_NOT_FOUND',
    );
    await rejected(
      h.review.setLink(reviewer.id, id, {
        variantId: variants['resina-ejemplo-flow-a2-4g']!,
        level: 'ALTERNATIVE' as never,
        reason: 'x',
      }),
      'INVALID_CORRECTION',
    );
    expect(await reviewAudit()).toHaveLength(0);
  });

  it('dos correcciones simultáneas dejan una sola relación vigente', async () => {
    const id = await importAndMatch('c5', {
      title: 'Resina Ejemplo Flow A2 jeringa',
    });
    await Promise.all(
      [
        'resina-ejemplo-flow-a2-4g',
        'resina-ejemplo-flow-a2-20g',
        'resina-ejemplo-flow-a1-4g',
      ].map((key) =>
        h.review.setLink(reviewer.id, id, {
          variantId: variants[key]!,
          level: 'POSSIBLE',
          reason: key,
        }),
      ),
    );
    expect(await currentLinks(id)).toHaveLength(1);
    expect(
      await h.prisma.publicationMatchLink.count({
        where: { publicationId: id },
      }),
    ).toBe(3);
  });
});

describe('HU-029 Motivo obligatorio', () => {
  it.each([
    ['sin motivo', undefined],
    ['con motivo vacío', ''],
    ['con motivo de solo espacios', '   \n '],
  ])(
    'una corrección de asociación %s se rechaza y nada cambia',
    async (_name, reason) => {
      const id = await importAndMatch('m1', {
        title: 'Resina Ejemplo Flow A2 jeringa 4 g',
      });
      const before = JSON.stringify(
        await h.prisma.publicationMatchLink.findMany({
          where: { publicationId: id },
        }),
      );
      await rejected(
        h.review.setLink(reviewer.id, id, {
          variantId: variants['resina-ejemplo-flow-a3-4g']!,
          level: 'EXACT',
          reason,
        }),
        'REASON_REQUIRED',
      );
      await rejected(
        h.review.setLink(reviewer.id, id, { variantId: null, reason }),
        'REASON_REQUIRED',
      );
      expect(
        JSON.stringify(
          await h.prisma.publicationMatchLink.findMany({
            where: { publicationId: id },
          }),
        ),
      ).toBe(before);
      expect(await reviewAudit()).toHaveLength(0);
    },
  );

  it('una corrección de normalización sin motivo se rechaza y nada cambia', async () => {
    const id = await importAndMatch('m2', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    await rejected(
      h.review.correctNormalization(reviewer.id, id, { unitsPerPack: 10 }),
      'REASON_REQUIRED',
    );
    await rejected(
      h.review.correctNormalization(reviewer.id, id, {
        unitsPerPack: 10,
        reason: ' ',
      }),
      'REASON_REQUIRED',
    );
    const row = await h.prisma.publication.findUniqueOrThrow({ where: { id } });
    expect(row.overrideUnitsPerPack).toBeNull();
    await rejected(
      h.review.revert(reviewer.id, id, { target: 'LINK', reason: '' }),
      'REASON_REQUIRED',
    );
    expect(await reviewAudit()).toHaveLength(0);
  });

  it('un motivo demasiado largo se rechaza', async () => {
    const id = await importAndMatch('m3', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    await rejected(
      h.review.setLink(reviewer.id, id, {
        variantId: null,
        reason: 'x'.repeat(501),
      }),
      'REASON_TOO_LONG',
    );
  });
});

describe('HU-029 Corregir la normalización', () => {
  it('guarda las unidades por envase como corrección manual, el original no cambia y el motivo se cierra', async () => {
    const id = await importAndMatch('n1', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    expect(
      (await h.review.getPublication(id)).reasons.map((r) => r.code),
    ).toEqual(['UNKNOWN_PACK_SIZE']);
    const versionsBefore = await h.prisma.publicationVersion.findMany({
      where: { publicationId: id },
    });

    const detail = await h.review.correctNormalization(reviewer.id, id, {
      unitsPerPack: 12,
      reason: 'La caja trae 12 jeringas según la ficha',
    });
    const row = await h.prisma.publication.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ unitsPerPack: null, overrideUnitsPerPack: 12 });
    expect(detail.normalization.effective.unitsPerPack).toBe(12);
    expect(detail.normalization.automatic.unitsPerPack).toBeNull();
    expect(detail.reasons).toEqual([]);
    expect(
      (await h.review.listQueue()).items.map((i) => i.publicationId),
    ).not.toContain(id);
    // The original content is untouched.
    expect(
      await h.prisma.publicationVersion.findMany({
        where: { publicationId: id },
      }),
    ).toEqual(versionsBefore);
    expect(
      (await reviewAudit('catalog.review.normalization_corrected'))[0],
    ).toMatchObject({
      actorUserId: reviewer.id,
      metadata: {
        before: { unitsPerPack: null },
        after: { unitsPerPack: 12 },
        reason: 'La caja trae 12 jeringas según la ficha',
      },
    });
  });

  it('prevalece sobre la renormalización automática', async () => {
    const id = await importAndMatch('n2', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    await h.review.correctNormalization(reviewer.id, id, {
      unitsPerPack: 12,
      reason: 'Ficha del proveedor',
    });
    await h.renormalization.renormalize();
    // And again after a new import with changed content.
    await h.sync(
      sourceId,
      [
        fileItem({
          id: 'n2',
          brand: 'Marca Ejemplo A',
          title: 'Resina Ejemplo Flow A2 jeringa 4 g nueva',
        }),
      ],
      { complete: false },
    );
    const row = await h.prisma.publication.findUniqueOrThrow({ where: { id } });
    expect(row.overrideUnitsPerPack).toBe(12);
    expect(
      (await h.review.getPublication(id)).normalization.effective.unitsPerPack,
    ).toBe(12);
  });

  it('una presentación ambigua se cierra solo cuando el revisor la declara resuelta', async () => {
    const id = await importAndMatch('n3', {
      title: 'Caja x 50 carpules x 100',
    });
    await h.review.correctNormalization(reviewer.id, id, {
      unitsPerPack: 50,
      reason: 'Son 50 carpules',
    });
    expect(
      (await h.review.getPublication(id)).reasons.map((r) => r.code),
    ).toEqual(['AMBIGUOUS_PRESENTATION']);
    const detail = await h.review.correctNormalization(reviewer.id, id, {
      resolves: ['AMBIGUOUS_PRESENTATION'],
      reason: 'Revisado con el proveedor',
    });
    expect(detail.reasons).toEqual([]);
    await h.renormalization.renormalize();
    expect((await h.review.getPublication(id)).reasons).toEqual([]);
  });

  it('el contenido por unidad corregido participa en el matching', async () => {
    const id = await importAndMatch('n4', {
      title: 'Resina Ejemplo Flow A2 jeringa',
    });
    expect(await currentLinks(id)).toHaveLength(0); // tie between 4 g and 20 g
    await h.review.correctNormalization(reviewer.id, id, {
      content: { amount: '20', unit: 'G' },
      reason: 'La ficha indica 20 g',
    });
    const [link] = await currentLinks(id);
    expect(link).toMatchObject({
      origin: 'AUTO',
      variant: { key: 'resina-ejemplo-flow-a2-20g' },
      level: 'EXACT',
    });
  });

  it('rechaza correcciones inválidas', async () => {
    const id = await importAndMatch('n5', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    await rejected(
      h.review.correctNormalization(reviewer.id, id, {
        unitsPerPack: 0,
        reason: 'x',
      }),
      'INVALID_CORRECTION',
    );
    await rejected(
      h.review.correctNormalization(reviewer.id, id, { reason: 'x' }),
      'INVALID_CORRECTION',
    );
    await rejected(
      h.review.correctNormalization(reviewer.id, id, {
        brandSlug: 'nada',
        reason: 'x',
      }),
      'INVALID_CORRECTION',
    );
  });
});

describe('HU-029 Decisión manual persistente', () => {
  it('la asociación manual se mantiene cuando se vuelve a ejecutar el matching, incluso con contenido nuevo, hasta que se revierte', async () => {
    const id = await importAndMatch('d1', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    await h.review.setLink(reviewer.id, id, {
      variantId: variants['resina-ejemplo-flow-a3-4g']!,
      level: 'POSSIBLE',
      reason: 'Decisión del revisor',
    });
    const manual = (await currentLinks(id))[0]!;

    h.clock.advanceMinutes(10);
    const again = await h.matching.matchAll();
    expect(again.skippedManual).toBe(1);
    // New content that the rules read differently does not override the reviewer.
    await h.sync(
      sourceId,
      [
        fileItem({
          id: 'd1',
          brand: 'Marca Ejemplo A',
          title: 'Resina Ejemplo Flow A1 jeringa 4 g',
        }),
      ],
      { complete: false },
    );
    await h.matching.matchAll();
    expect(await currentLinks(id)).toEqual([manual]);

    // Revert: the automatic matching applies again.
    await h.review.revert(reviewer.id, id, {
      target: 'LINK',
      reason: 'Ya no aplica',
    });
    const [auto] = await currentLinks(id);
    expect(auto).toMatchObject({
      origin: 'AUTO',
      variant: { key: 'resina-ejemplo-flow-a1-4g' },
    });
    const origins = (
      await h.prisma.publicationMatchLink.findMany({
        where: { publicationId: id },
        orderBy: { createdAt: 'asc' },
      })
    ).map((l) => l.origin);
    expect(origins).toEqual(['AUTO', 'MANUAL', 'AUTO']);
    expect(
      (await reviewAudit('catalog.review.link_reverted'))[0]!.metadata,
    ).toMatchObject({
      before: { origin: 'MANUAL', variantKey: 'resina-ejemplo-flow-a3-4g' },
      reason: 'Ya no aplica',
    });
  });

  it('una decisión de sin canónico también persiste frente al matching', async () => {
    const id = await importAndMatch('d2', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    await h.review.setLink(reviewer.id, id, {
      variantId: null,
      reason: 'No corresponde',
    });
    await h.matching.matchAll();
    const [link] = await currentLinks(id);
    expect(link).toMatchObject({ origin: 'MANUAL', variantId: null });
  });

  it('revertir sin decisión manual es un error, y revertir la normalización restaura la automática', async () => {
    const id = await importAndMatch('d3', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    await rejected(
      h.review.revert(reviewer.id, id, { target: 'LINK', reason: 'x' }),
      'NOTHING_TO_REVERT',
    );
    await rejected(
      h.review.revert(reviewer.id, id, {
        target: 'NORMALIZATION',
        reason: 'x',
      }),
      'NOTHING_TO_REVERT',
    );
    await h.review.correctNormalization(reviewer.id, id, {
      unitsPerPack: 12,
      reason: 'x',
    });
    const detail = await h.review.revert(reviewer.id, id, {
      target: 'NORMALIZATION',
      reason: 'Era un error',
    });
    expect(detail.normalization.effective.unitsPerPack).toBeNull();
    expect(detail.reasons.map((r) => r.code)).toEqual(['UNKNOWN_PACK_SIZE']);
  });
});

describe('HU-029 Original inalterable', () => {
  it('la base de datos rechaza modificar o borrar una versión del contenido original, para cualquiera', async () => {
    const id = await importAndMatch('o1', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    await expect(
      h.prisma.$executeRawUnsafe(
        `UPDATE publication_versions SET raw = '{"hacked":true}'::jsonb`,
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      h.prisma.$executeRawUnsafe('DELETE FROM publication_versions'),
    ).rejects.toThrow(/append-only/);
    expect(
      await h.prisma.publicationVersion.count({ where: { publicationId: id } }),
    ).toBe(1);
  });

  it('ninguna corrección de un revisor altera las versiones guardadas', async () => {
    const id = await importAndMatch('o2', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    const before = JSON.stringify(
      await h.prisma.publicationVersion.findMany({
        where: { publicationId: id },
      }),
    );
    await h.review.setLink(reviewer.id, id, { variantId: null, reason: 'x' });
    await h.review.correctNormalization(reviewer.id, id, {
      unitsPerPack: 3,
      reason: 'x',
    });
    await h.review.revert(reviewer.id, id, { target: 'LINK', reason: 'x' });
    expect(
      JSON.stringify(
        await h.prisma.publicationVersion.findMany({
          where: { publicationId: id },
        }),
      ),
    ).toBe(before);
    const detail = await h.review.getPublication(id);
    expect(detail.versions).toHaveLength(1);
  });
});

describe('HU-029 Reporte de un profesional', () => {
  it('entra a la cola con el motivo «reportada por un usuario» sin revelar la identidad de quien reporta', async () => {
    const id = await importAndMatch('rp1', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    const professional = await createUser(
      h.prisma,
      'Dra. Reportera Secreta',
      'reportera.secreta@example.test',
    );
    const result = await h.review.reportMatch(
      professional.id,
      id,
      '  Es el tono A3, no A2  ',
    );
    expect(result).toEqual({ created: true });

    const queue = await h.review.listQueue();
    const item = queue.items.find((i) => i.publicationId === id)!;
    expect(item.reasons.map((r) => r.code)).toContain('USER_REPORTED');
    expect(item.reasons.find((r) => r.code === 'USER_REPORTED')?.label).toBe(
      'Reportada por un usuario',
    );
    expect(item.reportCount).toBe(1);
    expect(item.reportComments).toEqual(['Es el tono A3, no A2']);

    const exposed = JSON.stringify([queue, await h.review.getPublication(id)]);
    for (const secret of [
      professional.id,
      professional.email,
      'Reportera',
      'Secreta',
    ]) {
      expect(exposed).not.toContain(secret);
    }
  });

  it('el comentario es opcional y está acotado', async () => {
    const id = await importAndMatch('rp2', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    const user = await createUser(h.prisma, 'Profesional Uno');
    expect(await h.review.reportMatch(user.id, id)).toEqual({ created: true });
    const other = await createUser(h.prisma, 'Profesional Dos');
    await rejected(
      h.review.reportMatch(other.id, id, 'x'.repeat(1001)),
      'COMMENT_TOO_LONG',
    );
  });

  it('reportar dos veces la misma publicación es idempotente, también en paralelo', async () => {
    const id = await importAndMatch('rp3', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    const user = await createUser(h.prisma, 'Profesional Tres');
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        h.review.reportMatch(user.id, id, 'otra vez'),
      ),
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(
      await h.prisma.matchReport.count({ where: { publicationId: id } }),
    ).toBe(1);
    expect(await reviewAudit('catalog.review.match_reported')).toHaveLength(1);
    const other = await createUser(h.prisma, 'Profesional Cuatro');
    expect((await h.review.reportMatch(other.id, id)).created).toBe(true);
    expect(
      (await h.review.listQueue()).items.find((i) => i.publicationId === id)
        ?.reportCount,
    ).toBe(2);
  });

  it('no se puede reportar una publicación inexistente ni una que no esté vigente', async () => {
    const user = await createUser(h.prisma, 'Profesional Cinco');
    await rejected(
      h.review.reportMatch(user.id, '3f1c1f3e-8c4e-4d5b-9d0e-0a1b2c3d4e5f'),
      'PUBLICATION_NOT_FOUND',
    );
    const id = await importAndMatch('rp5', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    await h.prisma.publication.update({
      where: { id },
      data: { status: 'MISSING_AT_SOURCE' },
    });
    await rejected(h.review.reportMatch(user.id, id), 'PUBLICATION_NOT_FOUND');
  });

  it('una corrección del revisor resuelve los reportes y permite reportar de nuevo después', async () => {
    const id = await importAndMatch('rp6', {
      title: 'Resina Ejemplo Flow A2 caja 10 jeringas 4 g',
    });
    const user = await createUser(h.prisma, 'Profesional Seis');
    await h.review.reportMatch(user.id, id, 'incorrecto');
    await h.review.setLink(reviewer.id, id, {
      variantId: variants['resina-ejemplo-flow-a3-4g']!,
      level: 'EXACT',
      reason: 'Tenían razón',
    });
    expect(
      (await h.review.listQueue()).items.map((i) => i.publicationId),
    ).not.toContain(id);
    expect((await h.review.reportMatch(user.id, id, 'sigue mal')).created).toBe(
      true,
    );
  });
});

describe('HU-029 Rol de revisión por script de administración', () => {
  const cli = (...args: string[]) =>
    execFileSync(
      fileURLToPath(new URL('../node_modules/.bin/tsx', import.meta.url)),
      [fileURLToPath(new URL('../src/cli.ts', import.meta.url)), ...args],
      {
        env: { ...process.env, DATABASE_URL: CATALOG_E2E_DATABASE_URL },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

  it('el script concede y revoca el rol, de forma idempotente y auditada', async () => {
    expect(await h.roles.has(reviewer.id, 'CATALOG_REVIEWER')).toBe(false);
    const granted = JSON.parse(
      cli(
        'grant-role',
        '--email',
        reviewer.email.toUpperCase(),
        '--role',
        'CATALOG_REVIEWER',
      ),
    );
    expect(granted).toMatchObject({
      userId: reviewer.id,
      role: 'CATALOG_REVIEWER',
      changed: true,
    });
    expect(await h.roles.has(reviewer.id, 'CATALOG_REVIEWER')).toBe(true);
    expect(
      JSON.parse(
        cli(
          'grant-role',
          '--email',
          reviewer.email,
          '--role',
          'CATALOG_REVIEWER',
        ),
      ).changed,
    ).toBe(false);
    expect(JSON.parse(cli('list-roles'))).toMatchObject([
      { email: reviewer.email, role: 'CATALOG_REVIEWER' },
    ]);

    expect(
      JSON.parse(
        cli(
          'revoke-role',
          '--email',
          reviewer.email,
          '--role',
          'CATALOG_REVIEWER',
        ),
      ).changed,
    ).toBe(true);
    expect(await h.roles.has(reviewer.id, 'CATALOG_REVIEWER')).toBe(false);

    const audit = await h.prisma.auditEvent.findMany({
      where: { action: { startsWith: 'platform_role.' } },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((e) => e.action)).toEqual([
      'platform_role.granted',
      'platform_role.revoked',
    ]);
    expect(audit[0]).toMatchObject({
      targetId: reviewer.id,
      metadata: { role: 'CATALOG_REVIEWER' },
    });
    expect(typeof (audit[0]!.metadata as { operator: string }).operator).toBe(
      'string',
    );
  });

  it('el script rechaza usuarios inexistentes, cuentas sin verificar y roles desconocidos', async () => {
    const unverified = await h.prisma.user.create({
      data: { name: 'Sin verificar', email: 'nover@example.test' },
    });
    expect(() =>
      cli(
        'grant-role',
        '--email',
        'nadie@example.test',
        '--role',
        'CATALOG_REVIEWER',
      ),
    ).toThrow(/USER_NOT_FOUND/);
    expect(() =>
      cli(
        'grant-role',
        '--email',
        unverified.email,
        '--role',
        'CATALOG_REVIEWER',
      ),
    ).toThrow(/USER_NOT_VERIFIED/);
    expect(() =>
      cli('grant-role', '--email', reviewer.email, '--role', 'ADMIN'),
    ).toThrow(/UNKNOWN_ROLE/);
    expect(await h.prisma.platformRoleAssignment.count()).toBe(0);
  });
});

describe('HU-029 Efecto en comparaciones guardadas', () => {
  it('el historial de relaciones permite reconstruir la asociación vigente en una fecha anterior a la corrección', async () => {
    const id = await importAndMatch('s1', {
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
    });
    const savedAt = h.clock.now(); // a future comparison would store this date
    h.clock.advanceMinutes(120);
    await h.review.setLink(reviewer.id, id, {
      variantId: variants['resina-ejemplo-flow-a3-4g']!,
      level: 'EXACT',
      reason: 'Corrección',
    });

    const asOf = (at: Date) =>
      h.prisma.publicationMatchLink.findMany({
        where: {
          publicationId: id,
          validFrom: { lte: at },
          OR: [{ validTo: null }, { validTo: { gt: at } }],
        },
        include: { variant: { select: { key: true } } },
      });
    // New searches read the correction ...
    expect((await currentLinks(id))[0]?.variant?.key).toBe(
      'resina-ejemplo-flow-a3-4g',
    );
    // ... while the link as it was when the comparison was saved is intact.
    const old = await asOf(savedAt);
    expect(old.map((l) => l.variant?.key)).toEqual([
      'resina-ejemplo-flow-a2-4g',
    ]);
    expect(old[0]).toMatchObject({ origin: 'AUTO', level: 'EXACT' });
  });
});
