import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { CatalogSeeder } from '../support/catalog.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import { DAY_MS } from '../support/clock.js';
import { anonSearch, freshIp } from './support.js';

const HOUR_MS = 3_600_000;
// A quantity that cannot be mistaken for anything else in a JSON body.
const QTY = 7391;

/**
 * The body as text, without UUIDs and timestamps: their digits could contain
 * the quantity by chance and make the "not exposed" check flaky.
 */
const withoutIds = (body: unknown): string =>
  JSON.stringify(body)
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      '<id>',
    )
    .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, '<date>');

interface OfferBody {
  title: string | null;
  sourceName: string;
  price: string | null;
  verifiedAt: string | null;
  stale: boolean;
  stock: { state: string; availability: string | null };
  [key: string]: unknown;
}

describe('HU-034 Precios y HU-035 Stock en la búsqueda', () => {
  let t: TestApp;
  let actor: Actor;
  let seeder: CatalogSeeder;
  let privateSource: { sourceId: string; supplierId: string };
  let publicSource: { sourceId: string; supplierId: string };

  const search = async (query = 'resina') => {
    const res = await actor.req('post', '/search', { query });
    expect(res.status).toBe(200);
    return res;
  };
  const offerTitled = async (title: string): Promise<OfferBody> => {
    const res = await search();
    const all = (res.body.results as { offers: OfferBody[] }[]).flatMap(
      (g) => g.offers,
    );
    const found = all.find((o) => o.title === title);
    if (!found) throw new Error(`offer "${title}" not in the results`);
    return found;
  };
  const verify = (ms: number, sourceId = privateSource.sourceId) =>
    t.prisma.offer.updateMany({
      where: { publication: { sourceId } },
      data: { verifiedAt: new Date(t.clock.now().getTime() + ms) },
    });

  beforeAll(async () => {
    t = await createTestApp();
    actor = await signedInUser(t);
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    t.clock.reset();
    actor = await signedInUser(t);
    seeder = new CatalogSeeder(t.prisma);
    await seeder.loadCanonical();
    privateSource = await seeder.source(
      'Tienda Privada',
      'ASSOCIATE',
      'Proveedor Privado',
      { isPrivateIntegration: true },
    );
    publicSource = await seeder.source('Sitio Público', 'EXTERNAL');
    await seeder.publish(privateSource.sourceId, [
      {
        id: 'prv-conf',
        title: 'Resina Ejemplo Flow A2 jeringa 4 g',
        stock: QTY,
        price: '10000',
      },
      {
        id: 'prv-cero',
        title: 'Resina Ejemplo Flow A3 jeringa 4 g',
        stock: 0,
        price: '10100',
      },
      {
        id: 'prv-neg',
        title: 'Resina Ejemplo Flow A3.5 jeringa 4 g',
        stock: -5,
        price: '10200',
      },
      {
        id: 'prv-notrack',
        title: 'Resina Ejemplo Flow B1 jeringa 4 g',
        stock: 'Disponible',
        price: '10300',
      },
    ]);
    await seeder.publish(publicSource.sourceId, [
      {
        id: 'pub-disp',
        title: 'Resina Otra Línea A2 jeringa 4 g',
        brand: 'Marca Ejemplo B',
        stock: 'in_stock',
      },
      {
        id: 'pub-sin',
        title: 'Resina Otra Línea A3 jeringa 4 g',
        brand: 'Marca Ejemplo B',
        stock: 'out_of_stock',
      },
      {
        id: 'pub-pedido',
        title: 'Resina Otra Línea B1 jeringa 4 g',
        brand: 'Marca Ejemplo B',
        stock: 'backorder',
      },
      {
        id: 'pub-numero',
        title: 'Resina Otra Línea C1 jeringa 4 g',
        brand: 'Marca Ejemplo B',
        stock: QTY + 1,
      },
      {
        id: 'pub-nada',
        title: 'Resina Otra Línea D2 jeringa 4 g',
        brand: 'Marca Ejemplo B',
        stock: null,
      },
    ]);
  });

  describe('HU-034 Precio fresco', () => {
    it('una oferta verificada hace menos de 72 horas aparece sin marca y con su fecha de verificación', async () => {
      t.clock.advance(71 * HOUR_MS);
      await verify(-HOUR_MS);
      const offer = await offerTitled('Resina Ejemplo Flow A2 jeringa 4 g');
      expect(offer.stale).toBe(false);
      expect(offer.verifiedAt).not.toBeNull();
      expect(offer.price).toBe('10000');
      const age =
        t.clock.now().getTime() - new Date(offer.verifiedAt!).getTime();
      expect(age).toBeGreaterThanOrEqual(HOUR_MS);
      expect(age).toBeLessThan(HOUR_MS + 10_000);
    });

    it('con la verificación recién hecha tampoco está marcada', async () => {
      const offer = await offerTitled('Resina Ejemplo Flow A2 jeringa 4 g');
      expect(offer.stale).toBe(false);
    });
  });

  describe('HU-034 Precio vencido por tiempo', () => {
    it('pasadas 72 horas se marca como desactualizado y conserva su fecha de última verificación', async () => {
      const before = await offerTitled('Resina Ejemplo Flow A2 jeringa 4 g');
      expect(before.stale).toBe(false);
      t.clock.advance(73 * HOUR_MS);
      const after = await offerTitled('Resina Ejemplo Flow A2 jeringa 4 g');
      expect(after.stale).toBe(true);
      expect(after.verifiedAt).toBe(before.verifiedAt);
    });

    it('el límite son 72 horas: unos segundos antes sigue vigente y unos segundos después vence', async () => {
      await verify(-72 * HOUR_MS + 30_000);
      expect(
        (await offerTitled('Resina Ejemplo Flow A2 jeringa 4 g')).stale,
      ).toBe(false);
      await verify(-72 * HOUR_MS - 30_000);
      expect(
        (await offerTitled('Resina Ejemplo Flow A2 jeringa 4 g')).stale,
      ).toBe(true);
    });

    it('una sincronización exitosa vuelve a dejar vigente el precio', async () => {
      t.clock.advance(80 * HOUR_MS);
      expect(
        (await offerTitled('Resina Ejemplo Flow A2 jeringa 4 g')).stale,
      ).toBe(true);
      await verify(0);
      expect(
        (await offerTitled('Resina Ejemplo Flow A2 jeringa 4 g')).stale,
      ).toBe(false);
    });
  });

  describe('HU-034 Precio vencido por falla', () => {
    const run = (status: 'FAILED' | 'PARTIAL', sourceId: string) =>
      t.prisma.syncRun.create({
        data: {
          sourceId,
          status,
          startedAt: new Date(Date.now() + 60_000),
          finishedAt: new Date(Date.now() + 61_000),
        },
      });

    it.each(['FAILED', 'PARTIAL'] as const)(
      'si la última sincronización de su fuente fue %s se marca aunque no hayan pasado 72 horas',
      async (status) => {
        await run(status, privateSource.sourceId);
        const failing = await offerTitled('Resina Ejemplo Flow A2 jeringa 4 g');
        expect(failing.stale).toBe(true);
        expect(failing.stock).toEqual({ state: 'STALE', availability: null });
        // Another source is unaffected.
        expect(
          (await offerTitled('Resina Otra Línea A2 jeringa 4 g')).stale,
        ).toBe(false);
      },
    );
  });

  describe('HU-034 Historial consultable', () => {
    it('los profesionales ven solo el precio vigente con su fecha, sin el historial', async () => {
      await seeder.publish(privateSource.sourceId, [
        {
          id: 'prv-conf',
          title: 'Resina Ejemplo Flow A2 jeringa 4 g',
          stock: QTY,
          price: '11500',
        },
      ]);
      const res = await search();
      const offer = (res.body.results as { offers: OfferBody[] }[])
        .flatMap((g) => g.offers)
        .find((o) => o.title === 'Resina Ejemplo Flow A2 jeringa 4 g')!;
      expect(offer.price).toBe('11500');
      expect(offer.verifiedAt).not.toBeNull();
      const text = JSON.stringify(res.body);
      expect(text).not.toContain('10000');
      expect(text).not.toMatch(/priceHistory|"history"|historial/i);
    });
  });

  describe('HU-035 Stock confirmado', () => {
    it('una integración privada con seguimiento de inventario, fresca, es CONFIRMED con su disponibilidad', async () => {
      expect(
        (await offerTitled('Resina Ejemplo Flow A2 jeringa 4 g')).stock,
      ).toEqual({ state: 'CONFIRMED', availability: 'AVAILABLE' });
    });
  });

  describe('HU-035 Cantidad cero o negativa', () => {
    it.each([
      ['Resina Ejemplo Flow A3 jeringa 4 g', 'cero'],
      ['Resina Ejemplo Flow A3.5 jeringa 4 g', 'negativa'],
    ])(
      'con cantidad %2$s (%1$s) aparece sin stock, nunca una cantidad',
      async (title) => {
        const res = await search();
        const offer = (res.body.results as { offers: OfferBody[] }[])
          .flatMap((g) => g.offers)
          .find((o) => o.title === title)!;
        expect(offer.stock).toEqual({
          state: 'CONFIRMED',
          availability: 'OUT_OF_STOCK',
        });
        expect(JSON.stringify(res.body)).not.toMatch(/[:,[]-5[,\]}]/);
      },
    );
  });

  describe('HU-035 Stock informado', () => {
    it('sin seguimiento de inventario es REPORTED (disponible según el proveedor)', async () => {
      expect(
        (await offerTitled('Resina Ejemplo Flow B1 jeringa 4 g')).stock,
      ).toEqual({ state: 'REPORTED', availability: 'AVAILABLE' });
    });

    it.each([
      ['Resina Otra Línea A2 jeringa 4 g', 'AVAILABLE'],
      ['Resina Otra Línea A3 jeringa 4 g', 'OUT_OF_STOCK'],
      ['Resina Otra Línea B1 jeringa 4 g', 'BACKORDER'],
    ])(
      'una fuente que declara disponibilidad (%s) es REPORTED %s',
      async (title, availability) => {
        expect((await offerTitled(title)).stock).toEqual({
          state: 'REPORTED',
          availability,
        });
      },
    );

    it('una fuente pública con un número tampoco confirma: es REPORTED', async () => {
      expect(
        (await offerTitled('Resina Otra Línea C1 jeringa 4 g')).stock,
      ).toEqual({ state: 'REPORTED', availability: 'AVAILABLE' });
    });
  });

  describe('HU-035 Stock desconocido', () => {
    it('una oferta sin ningún dato de stock es UNKNOWN', async () => {
      expect(
        (await offerTitled('Resina Otra Línea D2 jeringa 4 g')).stock,
      ).toEqual({ state: 'UNKNOWN', availability: null });
    });
  });

  describe('HU-035 Stock desactualizado', () => {
    it('con más de 72 horas es STALE y nunca se presenta como disponible, en ninguna oferta', async () => {
      t.clock.advance(73 * HOUR_MS);
      const res = await search();
      const offers = (res.body.results as { offers: OfferBody[] }[]).flatMap(
        (g) => g.offers,
      );
      for (const offer of offers) {
        if (offer.stock.state === 'UNKNOWN') continue;
        expect(offer.stock).toEqual({ state: 'STALE', availability: null });
        expect(offer.stale).toBe(true);
        expect(offer.verifiedAt).not.toBeNull();
      }
      expect(offers.some((o) => o.stock.state === 'STALE')).toBe(true);
      expect(
        offers.some(
          (o) =>
            o.stock.availability === 'AVAILABLE' ||
            o.stock.availability === 'BACKORDER',
        ),
      ).toBe(false);
    });

    it('si la última sincronización de la fuente falló, el stock queda STALE aunque sea reciente', async () => {
      await t.prisma.syncRun.create({
        data: {
          sourceId: publicSource.sourceId,
          status: 'FAILED',
          startedAt: new Date(Date.now() + 60_000),
          finishedAt: new Date(Date.now() + 61_000),
        },
      });
      expect(
        (await offerTitled('Resina Otra Línea A2 jeringa 4 g')).stock,
      ).toEqual({ state: 'STALE', availability: null });
    });
  });

  describe('HU-035 Cantidad no expuesta', () => {
    it('un stock confirmado con cantidad conocida se muestra como disponibilidad, sin la cantidad exacta', async () => {
      const res = await search();
      const body = withoutIds(res.body);
      expect(body).not.toContain(String(QTY));
      expect(body).not.toContain(String(QTY + 1));
      expect(body).not.toMatch(
        /stockQuantity|stockReported|quantity|cantidad/i,
      );
      const offer = (res.body.results as { offers: OfferBody[] }[])
        .flatMap((g) => g.offers)
        .find((o) => o.title === 'Resina Ejemplo Flow A2 jeringa 4 g')!;
      expect(Object.keys(offer.stock).sort()).toEqual([
        'availability',
        'state',
      ]);
      expect(offer).not.toHaveProperty('stockQuantity');
      expect(offer).not.toHaveProperty('stockReported');
    });

    it('un visitante anónimo tampoco la recibe', async () => {
      const res = await anonSearch(t, { query: 'resina' }, { ip: freshIp() });
      expect(res.status).toBe(200);
      const body = withoutIds(res.body);
      expect(body).not.toContain(String(QTY));
      expect(body).not.toMatch(/stockQuantity|stockReported/);
    });

    it('la cantidad se guarda y el staff sí puede verla en el detalle de revisión', async () => {
      const reviewer = await signedInUser(t, { name: 'Revisora' });
      await t.prisma.platformRoleAssignment.create({
        data: { userId: reviewer.userId, role: 'CATALOG_REVIEWER' },
      });
      const publication = await t.prisma.publication.findFirstOrThrow({
        where: { externalId: 'prv-conf' },
      });
      const res = await reviewer
        .req('get', `/catalog-review/publications/${publication.id}`)
        .expect(200);
      expect(res.body.offer).toMatchObject({
        stockQuantity: String(QTY),
        stock: { state: 'CONFIRMED', availability: 'AVAILABLE' },
        stale: false,
      });
      expect(res.body.priceHistory).toEqual([]);
    });
  });

  describe('HU-034/HU-035 Todo depende del tiempo del servidor, no del reloj del navegador', () => {
    it('al avanzar el tiempo las mismas ofertas pasan de vigentes a desactualizadas', async () => {
      const fresh = await offerTitled('Resina Ejemplo Flow A2 jeringa 4 g');
      t.clock.advance(3 * DAY_MS + HOUR_MS);
      const old = await offerTitled('Resina Ejemplo Flow A2 jeringa 4 g');
      expect([fresh.stale, old.stale]).toEqual([false, true]);
      expect(fresh.stock.state).toBe('CONFIRMED');
      expect(old.stock.state).toBe('STALE');
    });
  });
});
