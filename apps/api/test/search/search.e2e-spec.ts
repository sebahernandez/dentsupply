import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import {
  addMember,
  createClinic,
  signedInUser,
  type Actor,
} from '../support/clinics.js';
import { SEEDED } from '../support/catalog.js';
import { seedWorld, titlesOf, type SearchWorld } from './support.js';

interface Group {
  kind: string;
  id: string;
  name?: string;
  title?: string | null;
  offers: { publicationId: string; title: string | null }[];
}

describe('HU-003 Búsqueda autenticada', () => {
  let t: TestApp;
  let world: SearchWorld;
  let actor: Actor;

  const search = (body: object) => actor.req('post', '/search', body);

  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    world = await seedWorld(t);
    // Fictitious bulk data for pagination: 45 unclassified items.
    await world.seeder.publish(
      world.external.sourceId,
      Array.from({ length: 45 }, (_, i) => ({
        id: `mask-${i + 1}`,
        title: `Mascarilla quirúrgica lote ${i + 1}`,
        brand: null,
        sku: `MASK-${i + 1}`,
      })),
    );
    actor = await signedInUser(t);
  });
  afterAll(async () => {
    await t.close();
  });

  describe('Búsqueda por texto', () => {
    it('devuelve los productos que coinciden con el nombre, la marca o los atributos', async () => {
      const byName = await search({ query: 'resina flow' });
      expect(byName.status).toBe(200);
      expect(titlesOf(byName.body)[0]).toBe('Resina Ejemplo Flow');

      const byBrand = await search({ query: 'marca ejemplo b' });
      expect(titlesOf(byBrand.body)).toContain('Resina Otra Línea');
      expect(titlesOf(byBrand.body)).not.toContain('Anestesia Ejemplo');

      const byAttribute = await search({ query: 'a2 4 g' });
      const names = titlesOf(byAttribute.body);
      expect(names).toContain('Resina Ejemplo Flow');
      expect(names).toContain('Resina Otra Línea');
    });

    it('encuentra por el título y la marca de la publicación', async () => {
      const res = await search({ query: 'guantes nitrilo' });
      expect(titlesOf(res.body)).toEqual([SEEDED.external.gloves.title]);
    });

    it('no distingue mayúsculas, tildes ni errores de tipeo leves', async () => {
      const base = await search({ query: 'resina flow' });
      const baseIds = base.body.results.map((r: Group) => r.id);
      for (const query of [
        'RESINA FLOW',
        'resína flow',
        '  Résina,   FLOW!  ',
        'resinna flow',
        'resina fllow',
      ]) {
        const res = await search({ query });
        expect(res.status, query).toBe(200);
        expect(res.body.results[0]?.id, query).toBe(baseIds[0]);
      }
      const accents = await search({ query: 'ANESTÉSIA' });
      expect(titlesOf(accents.body)).toContain('Anestesia Ejemplo');
      const typo = await search({ query: 'anestesa ejemplo' });
      expect(titlesOf(typo.body)).toContain('Anestesia Ejemplo');
      const algodon = await search({ query: 'ALGODON' });
      expect(titlesOf(algodon.body)).toEqual([SEEDED.external.cotton.title]);
    });

    it('ordena por relevancia', async () => {
      // "ejemplo" appears in the canonical text of several variants; a query that
      // names a product fully must outrank one that only shares a word.
      const res = await search({ query: 'anestesia ejemplo 2%' });
      expect(titlesOf(res.body)[0]).toBe('Anestesia Ejemplo');
    });
  });

  describe('Búsqueda por código', () => {
    it('el código de barras exacto aparece primero, con o sin ceros a la izquierda', async () => {
      for (const query of [
        '7800000000016',
        '07800000000016',
        '7800 0000 00016',
      ]) {
        const res = await search({ query });
        expect(res.status, query).toBe(200);
        expect(titlesOf(res.body)[0], query).toBe('Resina Ejemplo Flow');
      }
    });

    it('el código de fabricante o el SKU exactos aparecen primero aunque otro texto coincida más', async () => {
      // A decoy whose title repeats the code text: same text relevance.
      await world.seeder.publish(world.external.sourceId, [
        {
          id: 'decoy-1',
          title: 'TE 100 repuesto para pieza de mano',
          brand: null,
          sku: 'DECOY-1',
        },
      ]);
      const bySku = await search({ query: 'te-100' });
      expect(bySku.status).toBe(200);
      expect(titlesOf(bySku.body)[0]).toBe('Resina Ejemplo Flow');
      expect(titlesOf(bySku.body)).toContain(
        'TE 100 repuesto para pieza de mano',
      );

      const byMfr = await search({ query: 'EJ-FLOW-A2' });
      expect(titlesOf(byMfr.body)[0]).toBe('Resina Ejemplo Flow');

      const unclassified = await search({ query: 'gua-m-100' });
      expect(titlesOf(unclassified.body)[0]).toBe(SEEDED.external.gloves.title);
    });
  });

  describe('Filtros', () => {
    it('solo muestra los resultados que cumplen todos los filtros aplicados', async () => {
      const all = await search({ query: 'resina' });
      expect(all.body.total).toBeGreaterThanOrEqual(3);

      const brand = await search({
        query: 'resina',
        filters: { brand: 'marca-ejemplo-b' },
      });
      expect(titlesOf(brand.body)).toEqual(['Resina Otra Línea']);

      const shade = await search({
        query: 'resina',
        filters: { attributes: { shade: 'A2' } },
      });
      expect(titlesOf(shade.body).sort()).toEqual([
        'Resina Ejemplo Flow',
        'Resina Otra Línea',
      ]);

      const both = await search({
        query: 'resina',
        filters: {
          brand: 'marca-ejemplo-a',
          attributes: { shade: 'a2', contentPerUnit: '4,0 g' },
        },
      });
      expect(titlesOf(both.body)).toEqual(['Resina Ejemplo Flow']);

      const none = await search({
        query: 'resina',
        filters: { brand: 'marca-ejemplo-b', attributes: { shade: 'A3' } },
      });
      expect(none.status).toBe(200);
      expect(none.body.total).toBe(0);
      expect(none.body.results).toEqual([]);
    });

    it('ofrece las marcas y los valores de atributo disponibles', async () => {
      const res = await search({ query: 'resina' });
      expect(
        res.body.facets.brands.map((b: { slug: string }) => b.slug),
      ).toEqual(['marca-ejemplo-a', 'marca-ejemplo-b']);
      const shade = res.body.facets.attributes.find(
        (a: { key: string }) => a.key === 'shade',
      );
      expect(shade.label).toBe('Tono');
      expect(shade.values.map((v: { value: string }) => v.value)).toContain(
        'A2',
      );
      // Facets describe the matches BEFORE the filters, so they stay selectable.
      const filtered = await search({
        query: 'resina',
        filters: { brand: 'marca-ejemplo-b' },
      });
      expect(filtered.body.facets.brands).toHaveLength(2);
    });

    it('rechaza filtros mal formados', async () => {
      const res = await search({
        query: 'resina',
        filters: { attributes: { 'x; drop': 'y' } },
      });
      expect(res.status).toBe(400);
      const extra = await search({ query: 'resina', filters: { unknown: 1 } });
      expect(extra.status).toBe(400);
    });
  });

  describe('Paginación', () => {
    it('20 resultados por página, sin repetidos ni omitidos, y el total', async () => {
      const pages = [];
      for (const page of [1, 2, 3]) {
        const res = await search({ query: 'mascarilla quirurgica', page });
        expect(res.status).toBe(200);
        expect(res.body.total).toBe(45);
        expect(res.body.totalPages).toBe(3);
        expect(res.body.pageSize).toBe(20);
        pages.push(res.body.results as Group[]);
      }
      expect(pages.map((p) => p.length)).toEqual([20, 20, 5]);
      const ids = pages.flat().map((r) => r.id);
      expect(new Set(ids).size).toBe(45);
      const known = await t.prisma.publication.findMany({
        where: { externalId: { startsWith: 'mask-' } },
        select: { id: true },
      });
      expect(new Set(ids)).toEqual(new Set(known.map((p) => p.id)));
      // Stable: asking again returns exactly the same order.
      const again = await search({ query: 'mascarilla quirurgica', page: 2 });
      expect(again.body.results.map((r: Group) => r.id)).toEqual(
        pages[1]?.map((r) => r.id),
      );
      const beyond = await search({ query: 'mascarilla quirurgica', page: 4 });
      expect(beyond.body.results).toEqual([]);
      expect(beyond.body.total).toBe(45);
    });
  });

  describe('Ranking neutral', () => {
    it('el orden no depende de si el proveedor es asociado o externo', async () => {
      const item = (id: string) => ({
        id,
        title: 'Cemento de ionómero neutral prueba',
        brand: null,
        price: '9990',
        stock: 3,
      });
      await world.seeder.publish(world.associate.sourceId, [
        item('neutral-assoc'),
      ]);
      await world.seeder.publish(world.external.sourceId, [
        item('neutral-ext'),
      ]);

      const order = async () => {
        const res = await search({ query: 'cemento ionomero neutral' });
        expect(res.body.total).toBe(2);
        return (res.body.results as Group[]).map((r) => r.id);
      };
      const first = await order();
      // Same data, kinds swapped: the order must not move.
      await t.prisma.supplier.update({
        where: { id: world.associate.supplierId },
        data: { kind: 'EXTERNAL' },
      });
      await t.prisma.supplier.update({
        where: { id: world.external.supplierId },
        data: { kind: 'ASSOCIATE' },
      });
      expect(await order()).toEqual(first);
      // With equal relevance the only tiebreaks are the name and the id.
      expect(first).toEqual([...first].sort());
      await t.prisma.supplier.update({
        where: { id: world.associate.supplierId },
        data: { kind: 'ASSOCIATE' },
      });
      await t.prisma.supplier.update({
        where: { id: world.external.supplierId },
        data: { kind: 'EXTERNAL' },
      });
    });
  });

  describe('Solo publicaciones activas', () => {
    it.each(['MISSING_AT_SOURCE', 'NOT_CURRENT', 'INVALID'] as const)(
      'una publicación %s no aparece',
      async (status) => {
        const gloves = await t.prisma.publication.findFirstOrThrow({
          where: { externalId: SEEDED.external.gloves.id },
        });
        const flow = await t.prisma.publication.findFirstOrThrow({
          where: { externalId: SEEDED.external.flowA2.id },
        });
        await t.prisma.publication.updateMany({
          where: { id: { in: [gloves.id, flow.id] } },
          data: { status },
        });
        try {
          const loose = await search({ query: 'guantes nitrilo' });
          expect(loose.body.total).toBe(0);
          const classified = await search({ query: 'resina flow' });
          const offers = (classified.body.results as Group[]).flatMap((r) =>
            r.offers.map((o) => o.publicationId),
          );
          expect(offers).not.toContain(flow.id);
          expect(offers.length).toBeGreaterThan(0);
        } finally {
          await t.prisma.publication.updateMany({
            where: { id: { in: [gloves.id, flow.id] } },
            data: { status: 'ACTIVE' },
          });
        }
      },
    );
  });

  describe('Sin resultados', () => {
    it('informa que no hay resultados, sin sugerir nada', async () => {
      const res = await search({ query: 'zzzqxwv' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        total: 0,
        results: [],
        coverage: 'complete',
      });
      expect(res.body.alternatives.items).toEqual([]);
      expect(res.body.code).toBeUndefined();
    });
  });

  describe('Consulta inválida', () => {
    it.each([['a'], ['   '], ['!!'], ['x'.repeat(201)]])(
      'rechaza %j con un error de validación y no guarda historial',
      async (query) => {
        const before = await t.prisma.searchHistoryEntry.count();
        const res = await search({ query });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.fields.query).toBeDefined();
        expect(await t.prisma.searchHistoryEntry.count()).toBe(before);
      },
    );

    it('acepta el límite exacto de 200 caracteres y 2 caracteres útiles', async () => {
      expect((await search({ query: 'x'.repeat(200) })).status).toBe(200);
      expect((await search({ query: 'a2' })).status).toBe(200);
    });

    it('la consulta no puede ir en la URL: GET /search no existe', async () => {
      const res = await actor.req('get', '/search?q=resina');
      expect(res.status).toBe(404);
    });
  });

  describe('Historial', () => {
    let owner: Actor;
    let admin: Actor;
    let outsider: Actor;

    beforeAll(async () => {
      owner = await signedInUser(t);
      admin = await signedInUser(t);
      outsider = await signedInUser(t);
      // The admin of the owner's clinic.
      const clinicId = await createClinic(admin);
      await addMember(t, admin, clinicId, owner, 'MEMBER');
    });

    it('Historial privado', async () => {
      await owner.req('post', '/search', { query: 'resina flow' }).expect(200);
      await owner
        .req('post', '/search', {
          query: 'anestesia',
          filters: { brand: 'marca-ejemplo-a' },
        })
        .expect(200);
      const res = await owner.req('get', '/search/history');
      expect(res.status).toBe(200);
      expect(res.body.entries).toHaveLength(2);
      // Newest first, with text, filters, date and result count (no results).
      expect(res.body.entries[0]).toMatchObject({
        queryText: 'anestesia',
        filters: { brand: 'marca-ejemplo-a' },
        resultCount: 1,
      });
      expect(res.body.entries[1].queryText).toBe('resina flow');
      expect(
        new Date(res.body.entries[0].createdAt).getTime(),
      ).toBeGreaterThanOrEqual(
        new Date(res.body.entries[1].createdAt).getTime(),
      );
      expect(JSON.stringify(res.body)).not.toContain('offers');
      // Nobody else, not even the clinic's ADMIN.
      for (const other of [admin, outsider]) {
        const theirs = await other.req('get', '/search/history');
        expect(theirs.status).toBe(200);
        expect(JSON.stringify(theirs.body)).not.toContain('resina flow');
        expect(theirs.body.entries).toEqual([]);
      }
      const entryId = res.body.entries[0].id as string;
      expect(
        (await admin.req('delete', `/search/history/${entryId}`)).status,
      ).toBe(404);
      expect(
        (await admin.req('post', `/search/history/${entryId}/rerun`)).status,
      ).toBe(404);
    });

    it('Paginar no duplica el historial', async () => {
      const before = await t.prisma.searchHistoryEntry.count({
        where: { userId: owner.userId },
      });
      const first = await owner.req('post', '/search', {
        query: 'mascarilla quirurgica',
      });
      expect(first.body.historyEntryId).toEqual(expect.any(String));
      for (const page of [2, 3, 2]) {
        const next = await owner.req('post', '/search', {
          query: 'mascarilla quirurgica',
          page,
        });
        expect(next.status).toBe(200);
        expect(next.body.historyEntryId).toBeNull();
      }
      expect(
        await t.prisma.searchHistoryEntry.count({
          where: { userId: owner.userId },
        }),
      ).toBe(before + 1);
    });

    it('Repetir desde el historial', async () => {
      const first = await owner.req('post', '/search', {
        query: 'mascarilla quirurgica',
      });
      const entryId = first.body.historyEntryId as string;
      expect(first.body.total).toBe(45);
      // The catalog changes after the entry was saved.
      await world.seeder.publish(world.external.sourceId, [
        {
          id: 'mask-46',
          title: 'Mascarilla quirúrgica lote 46',
          brand: null,
          sku: 'MASK-46',
        },
      ]);
      const rerun = await owner.req('post', `/search/history/${entryId}/rerun`);
      expect(rerun.status).toBe(200);
      // Current catalog data...
      expect(rerun.body.total).toBe(46);
      // ... recorded as a NEW entry; the old one keeps its count.
      expect(rerun.body.historyEntryId).not.toBe(entryId);
      const list = await owner.req('get', '/search/history');
      const byId = new Map(
        list.body.entries.map((e: { id: string; resultCount: number }) => [
          e.id,
          e.resultCount,
        ]),
      );
      expect(byId.get(entryId)).toBe(45);
      expect(byId.get(rerun.body.historyEntryId)).toBe(46);
    });

    it('Borrar historial', async () => {
      const list = await owner.req('get', '/search/history');
      const ids = list.body.entries.map(
        (e: { id: string }) => e.id,
      ) as string[];
      expect(ids.length).toBeGreaterThan(2);
      const one = ids[0]!;
      expect((await owner.req('delete', `/search/history/${one}`)).status).toBe(
        204,
      );
      expect(
        await t.prisma.searchHistoryEntry.findUnique({ where: { id: one } }),
      ).toBeNull();
      // Gone for good.
      expect((await owner.req('delete', `/search/history/${one}`)).status).toBe(
        404,
      );
      expect(
        (await owner.req('post', `/search/history/${one}/rerun`)).status,
      ).toBe(404);
      // The admin's and the outsider's history is untouched by the owner's delete-all.
      await admin.req('post', '/search', { query: 'resina' }).expect(200);
      expect((await owner.req('delete', '/search/history')).status).toBe(204);
      expect((await owner.req('get', '/search/history')).body.entries).toEqual(
        [],
      );
      expect(
        await t.prisma.searchHistoryEntry.count({
          where: { userId: owner.userId },
        }),
      ).toBe(0);
      expect(
        (await admin.req('get', '/search/history')).body.entries,
      ).toHaveLength(1);
    });
  });
});
