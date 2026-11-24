import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import { SEEDED } from '../support/catalog.js';
import { seedWorld, type SearchWorld } from './support.js';

interface Offer {
  publicationId: string;
  title: string | null;
  supplierName: string;
  sourceName: string;
  level: 'EXACT' | 'POSSIBLE' | 'ALTERNATIVE' | null;
  preselectable: boolean;
  evidence: {
    rule: string;
    matchedFields: { field: string; publicationValue: string }[];
  } | null;
  differences: { key: string; label: string }[];
  price: string | null;
  currency: string | null;
  pricePerUnit: string | null;
  stockReported: string | null;
  stockState: string;
  shipping: string | null;
  verifiedAt: string | null;
  stale: boolean;
}
interface Group {
  kind: 'VARIANT' | 'UNCLASSIFIED';
  id: string;
  name?: string;
  label?: string;
  title?: string | null;
  offers: Offer[];
}

describe('HU-004 Clasificación visible', () => {
  let t: TestApp;
  let world: SearchWorld;
  let actor: Actor;

  const search = async (query: string) => {
    const res = await actor.req('post', '/search', { query });
    expect(res.status).toBe(200);
    return res.body as {
      results: Group[];
      alternatives: {
        warningKey: string;
        items: (Group & {
          level: string;
          preselectable: boolean;
          warningKey: string;
          alternativeTo: string[];
        })[];
      };
    };
  };
  const offers = (groups: Group[]) => groups.flatMap((g) => g.offers);

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    world = await seedWorld(t);
    actor = await signedInUser(t);
  });
  afterAll(async () => {
    await t.close();
  });
  afterEach(async () => {
    await t.prisma.syncRun.deleteMany({ where: { errorCode: 'TEST' } });
    await t.prisma.offer.updateMany({
      data: { verifiedAt: new Date(Date.now() - 1000) },
    });
  });

  it('Nivel siempre visible', async () => {
    const { results } = await search('resina');
    expect(results.length).toBeGreaterThan(0);
    for (const group of results) {
      for (const offer of group.offers) {
        if (group.kind === 'VARIANT') {
          expect(['EXACT', 'POSSIBLE']).toContain(offer.level);
        } else {
          // "sin clasificar": no level, labeled as such.
          expect(group.label).toBe('sin clasificar');
          expect(offer.level).toBeNull();
        }
      }
    }
    const levels = new Set(offers(results).map((o) => o.level));
    expect(levels).toEqual(new Set(['EXACT', 'POSSIBLE', null]));
  });

  it('Evidencia de la coincidencia', async () => {
    const { results } = await search('resina flow');
    const flow = results.find((g) => g.name === 'Resina Ejemplo Flow')!;
    const byGtin = flow.offers.find(
      (o) => o.evidence?.rule === 'IDENTIFIER_GTIN',
    )!;
    expect(byGtin.level).toBe('EXACT');
    expect(byGtin.evidence?.matchedFields).toContainEqual(
      expect.objectContaining({ field: 'gtin' }),
    );
    const byAttributes = flow.offers.find(
      (o) => o.evidence?.rule === 'ATTRIBUTES_COMPLETE',
    )!;
    const fields = byAttributes.evidence!.matchedFields.map((f) => f.field);
    expect(fields).toEqual(
      expect.arrayContaining(['brand', 'productLine', 'attribute:shade']),
    );
  });

  it('Diferencias en POSSIBLE', async () => {
    const { results } = await search('resina otra linea');
    const group = results.find((g) => g.name === 'Resina Otra Línea')!;
    const possible = group.offers.find((o) => o.level === 'POSSIBLE')!;
    expect(possible.title).toBe(SEEDED.external.otherLineNoShade.title);
    // The shade could not be confirmed: highlighted by key and label.
    expect(possible.differences).toEqual([{ key: 'shade', label: 'Tono' }]);
    const exact = group.offers.find((o) => o.level === 'EXACT')!;
    expect(exact.differences).toEqual([]);
    // EXACT offers come before POSSIBLE ones.
    expect(group.offers.map((o) => o.level)).toEqual(['EXACT', 'POSSIBLE']);
  });

  it('ALTERNATIVE separada y advertida', async () => {
    const { results, alternatives } = await search('resina flow');
    const flowIds = results
      .filter((g) => g.kind === 'VARIANT')
      .map((g) => g.id);
    // Never mixed with EXACT/POSSIBLE results...
    expect(offers(results).some((o) => o.level === 'ALTERNATIVE')).toBe(false);
    // ... but in their own section, with the non-equivalence warning.
    expect(alternatives.warningKey).toBe(
      'catalog.alternative.not_clinically_equivalent',
    );
    expect(alternatives.items.length).toBeGreaterThan(0);
    for (const alt of alternatives.items) {
      expect(alt.level).toBe('ALTERNATIVE');
      expect(alt.warningKey).toBe(alternatives.warningKey);
      expect(alt.alternativeTo.every((id) => flowIds.includes(id))).toBe(true);
      expect(flowIds).not.toContain(alt.id);
      expect(alt.offers.length).toBeGreaterThan(0);
      expect(alt.offers.every((o) => o.level === 'ALTERNATIVE')).toBe(true);
    }
    expect(alternatives.items.map((a) => a.name)).toContain(
      'Resina Otra Línea',
    );
  });

  it('Una alternativa nunca repite un producto que ya coincide con la búsqueda', async () => {
    const { results, alternatives } = await search('resina');
    const matched = new Set(results.map((g) => g.id));
    expect(alternatives.items.every((a) => !matched.has(a.id))).toBe(true);
  });

  it('Nada preseleccionado salvo EXACT', async () => {
    const { results, alternatives } = await search('resina');
    for (const offer of [
      ...offers(results),
      ...alternatives.items.flatMap((a) => a.offers),
    ]) {
      expect(offer.preselectable).toBe(offer.level === 'EXACT');
    }
    expect(alternatives.items.every((a) => a.preselectable === false)).toBe(
      true,
    );
    expect(
      offers(results).some((o) => o.level === 'POSSIBLE' && o.preselectable),
    ).toBe(false);
  });

  it('Vigencia y fuente visibles', async () => {
    const { results } = await search('resina flow');
    const offer = offers(results).find(
      (o) => o.sourceName === 'Fuente Asociada',
    )!;
    expect(offer.sourceName).toBe('Fuente Asociada');
    expect(offer.supplierName).toBe('Proveedor Fuente Asociada');
    expect(new Date(offer.verifiedAt!).toString()).not.toBe('Invalid Date');
    expect(offer.stale).toBe(false);
  });

  describe('Desactualizada solo si la última sincronización posterior falló', () => {
    const addRun = (
      sourceId: string,
      status: 'FAILED' | 'PARTIAL' | 'COMPLETED',
      startedAt: Date,
    ) =>
      t.prisma.syncRun.create({
        data: {
          sourceId,
          status,
          startedAt,
          finishedAt: startedAt,
          errorCode: 'TEST',
        },
      });
    const ahead = (ms: number) => new Date(Date.now() + ms);
    const staleOf = async (sourceName: string) => {
      const { results } = await search('resina flow');
      // Distinct values: every offer of that source must agree.
      return [
        ...new Set(
          offers(results)
            .filter((o) => o.sourceName === sourceName)
            .map((o) => o.stale),
        ),
      ];
    };

    it.each(['FAILED', 'PARTIAL'] as const)(
      'una sincronización %s posterior marca la oferta como desactualizada',
      async (status) => {
        await addRun(world.external.sourceId, status, ahead(60_000));
        expect(await staleOf('Fuente Externa')).toEqual([true]);
        // Only that source: the other one is unaffected.
        expect(await staleOf('Fuente Asociada')).toEqual([false]);
      },
    );

    it('el valor de verificación mostrado es el de la última verificación exitosa', async () => {
      const verifiedAt = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      await t.prisma.offer.updateMany({
        where: { publication: { sourceId: world.external.sourceId } },
        data: { verifiedAt },
      });
      await addRun(world.external.sourceId, 'FAILED', ahead(60_000));
      const { results } = await search('resina flow');
      const offer = offers(results).find(
        (o) => o.sourceName === 'Fuente Externa',
      )!;
      expect(offer.stale).toBe(true);
      expect(offer.verifiedAt).toBe(verifiedAt.toISOString());
    });

    it('una sincronización posterior exitosa no la marca', async () => {
      await addRun(world.external.sourceId, 'FAILED', ahead(60_000));
      await addRun(world.external.sourceId, 'COMPLETED', ahead(120_000));
      expect(await staleOf('Fuente Externa')).toEqual([false]);
    });

    it('una falla anterior a la verificación no la marca', async () => {
      await addRun(world.external.sourceId, 'FAILED', ahead(60_000));
      await t.prisma.offer.updateMany({
        data: { verifiedAt: ahead(5 * 60_000) },
      });
      expect(await staleOf('Fuente Externa')).toEqual([false]);
    });

    it('no existe un umbral de antigüedad: una oferta muy vieja de una fuente sana no se marca', async () => {
      await t.prisma.offer.updateMany({
        data: { verifiedAt: new Date('2020-01-01T00:00:00Z') },
      });
      expect(await staleOf('Fuente Externa')).toEqual([false]);
    });

    it('una sincronización en curso no marca nada', async () => {
      await t.prisma.syncRun.create({
        data: {
          sourceId: world.external.sourceId,
          status: 'RUNNING',
          startedAt: ahead(60_000),
          errorCode: 'TEST',
        },
      });
      expect(await staleOf('Fuente Externa')).toEqual([false]);
    });
  });

  it('Precio desconocido', async () => {
    const { results } = await search('resina otra linea');
    const unknown = results
      .flatMap((g) => g.offers)
      .find((o) => o.title === SEEDED.external.otherLineNoShade.title)!;
    // No price at all: never an estimate, never a zero.
    expect(unknown.price).toBeNull();
    expect(unknown.pricePerUnit).toBeNull();
    expect(unknown.currency).toBe('CLP');
  });

  it('Stock desconocido', async () => {
    const { results } = await search('resina otra linea');
    const unknown = offers(results).find(
      (o) => o.title === SEEDED.external.otherLineNoShade.title,
    )!;
    expect(unknown.stockReported).toBeNull();
    expect(unknown.stockState).toBe('UNKNOWN');
    // Shipping not declared by the source: the client says "por confirmar".
    expect(unknown.shipping).toBeNull();
  });

  it('El precio por unidad solo existe con las unidades por envase conocidas, sin redondeo', async () => {
    const { results } = await search('anestesia ejemplo');
    const offer = offers(results)[0]!;
    // 12990 per pack of 50 carpules.
    expect(offer.price).toBe('12990');
    expect(offer.pricePerUnit).toBe('259.8');
    const flow = await search('resina flow');
    expect(offers(flow.results).every((o) => o.pricePerUnit === null)).toBe(
      true,
    );
  });

  it('La publicación sin canónico aparece como «sin clasificar» y nunca preseleccionada', async () => {
    const { results } = await search('algodon');
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      kind: 'UNCLASSIFIED',
      label: 'sin clasificar',
    });
    expect(results[0]?.offers[0]).toMatchObject({
      level: null,
      preselectable: false,
    });
  });
});
