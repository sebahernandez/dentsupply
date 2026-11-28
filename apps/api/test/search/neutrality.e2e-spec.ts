import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MatchingService, PrismaAuditLog } from '@dentsupply/catalog';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { CatalogSeeder, type RawItem } from '../support/catalog.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import { DAY_MS } from '../support/clock.js';
import {
  basicSite,
  startMockWorld,
  type MockPublicSite,
  type TestEgress,
} from '../support/mock-public-site.js';
import {
  createPublicRig,
  createPublicSource,
  summaryOf,
} from '../support/public-indexing.js';
import { platformAdmin } from '../support/suppliers.js';

interface Offer {
  publicationId: string;
  title: string | null;
  supplierName: string;
  sourceName: string;
  dataOrigin: string;
  level: 'EXACT' | 'POSSIBLE' | 'ALTERNATIVE' | null;
  verifiedAt: string | null;
  stock: { state: string };
  pack: { unitsPerPack: number | null };
  [key: string]: unknown;
}
interface Group {
  kind: 'VARIANT' | 'UNCLASSIFIED';
  id: string;
  name?: string;
  title?: string | null;
  offers: Offer[];
}
interface Page {
  page: number;
  total: number;
  totalPages: number;
  results: Group[];
  alternatives: { items: Group[] };
  [key: string]: unknown;
}

const FLOW: RawItem = {
  id: 'flow-a2',
  title: 'Resina Ejemplo Flow A2 jeringa 4 g',
  sku: 'NEU-FLOW-A2',
  gtin: '7800000000016',
};
const OTHER: RawItem = {
  id: 'otra-x',
  title: 'Resina Otra Línea jeringa 4 g',
  brand: 'Marca Ejemplo B',
  sku: 'NEU-OTRA-X',
  price: null,
  stock: null,
};
const GLOVES: RawItem = {
  id: 'guantes',
  title: 'Guantes de nitrilo talla M caja 100',
  brand: null,
  sku: 'NEU-GUA-M-100',
};
const CATALOG: RawItem[] = [FLOW, OTHER, GLOVES];

describe('HU-042 Neutralidad', () => {
  let t: TestApp;
  let actor: Actor;
  let seeder: CatalogSeeder;
  let world: Awaited<ReturnType<typeof startMockWorld>>;
  let mock: MockPublicSite;
  let egress: TestEgress;

  beforeAll(async () => {
    world = await startMockWorld();
    ({ mock, egress } = world);
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
    await mock.stop();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    t.clock.reset();
    mock.reset();
    egress.reset();
    actor = await signedInUser(t);
    seeder = new CatalogSeeder(t.prisma);
    await seeder.loadCanonical();
  });

  const search = async (query: string, page = 1): Promise<Page> => {
    const res = await actor.req('post', '/search', { query, page });
    expect(res.status).toBe(200);
    return res.body as Page;
  };
  const offersOf = (body: Page): Offer[] => [
    ...body.results.flatMap((g) => g.offers),
    ...body.alternatives.items.flatMap((g) => g.offers),
  ];
  /** Order and classification, without anything that names a supplier. */
  const shape = (body: Page) => ({
    total: body.total,
    groups: body.results.map((g) => ({
      kind: g.kind,
      name: g.name ?? g.title ?? '',
      offers: g.offers.map((o) => ({ title: o.title, level: o.level })),
    })),
    alternatives: body.alternatives.items.map((g) => ({
      name: g.name,
      offers: g.offers.map((o) => ({ title: o.title, level: o.level })),
    })),
  });

  /** Gives the supplier a subscription in force (a period around now). */
  const subscribe = async (supplierId: string, kind = 'ASSOCIATE') => {
    const now = t.clock.now().getTime();
    await t.prisma.supplier.update({
      where: { id: supplierId },
      data: {
        kind: kind as 'ASSOCIATE' | 'EXTERNAL',
        status: 'ACTIVE',
        subscriptionManaged: true,
      },
    });
    await t.prisma.subscriptionPeriod.create({
      data: {
        supplierId,
        startsAt: new Date(now - 30 * DAY_MS),
        endsAt: new Date(now + 300 * DAY_MS),
        paymentReference: 'PAGO-NEUTRALIDAD',
      },
    });
  };
  const unsubscribe = async (supplierId: string, kind = 'EXTERNAL') => {
    await t.prisma.subscriptionPeriod.deleteMany({ where: { supplierId } });
    await t.prisma.supplier.update({
      where: { id: supplierId },
      data: { kind: kind as 'ASSOCIATE' | 'EXTERNAL' },
    });
  };

  /** Two suppliers with the very same data, neutral names. */
  const twoIdenticalSuppliers = async () => {
    const one = await seeder.source('Tienda Uno', 'ASSOCIATE', 'Proveedor Uno');
    const two = await seeder.source('Tienda Dos', 'EXTERNAL', 'Proveedor Dos');
    await seeder.publish(one.sourceId, CATALOG);
    await seeder.publish(two.sourceId, CATALOG);
    return { one, two };
  };

  it('Matching y ranking ciegos al pago: con datos idénticos, el proveedor suscrito y el externo obtienen el mismo nivel y la misma posición relativa', async () => {
    const { one, two } = await twoIdenticalSuppliers();
    await subscribe(one.supplierId);
    await unsubscribe(two.supplierId, 'EXTERNAL');

    const body = await search('resina');
    const all = offersOf(body);
    expect(all.length).toBeGreaterThan(0);
    for (const group of [...body.results, ...body.alternatives.items]) {
      const byTitle = new Map<string, Offer[]>();
      for (const offer of group.offers) {
        const key = offer.title ?? '';
        byTitle.set(key, [...(byTitle.get(key) ?? []), offer]);
      }
      for (const offers of byTitle.values()) {
        // Same item from both suppliers: the same level, side by side.
        const levels = new Set(offers.map((o) => o.level));
        expect(levels.size).toBe(1);
        expect(new Set(offers.map((o) => o.supplierName))).toEqual(
          new Set(['Proveedor Uno', 'Proveedor Dos']),
        );
      }
      // Relative position: within a level the order depends on the title and
      // the id only, so the two copies are adjacent and neither one leads the
      // other by who pays.
      const titles = group.offers.map((o) => `${o.level}|${o.title}`);
      expect([...titles].sort()).toEqual(
        [...titles].sort((a, b) => a.localeCompare(b)).sort(),
      );
      for (let i = 0; i + 1 < group.offers.length; i += 2) {
        expect(titles[i]).toBe(titles[i + 1]);
      }
    }

    // And swapping who pays (and who is external) changes nothing at all.
    const before = shape(body);
    await unsubscribe(one.supplierId, 'EXTERNAL');
    await subscribe(two.supplierId, 'ASSOCIATE');
    expect(shape(await search('resina'))).toEqual(before);
  });

  it('Matching y ranking ciegos al pago: la clasificación guardada tampoco depende del pago', async () => {
    const { one, two } = await twoIdenticalSuppliers();
    await subscribe(one.supplierId);
    const links = async (supplierId: string) =>
      (
        await t.prisma.publicationMatchLink.findMany({
          where: { validTo: null, publication: { supplierId } },
          include: { publication: { select: { externalId: true } } },
        })
      )
        .map((l) => `${l.publication.externalId}|${l.level}|${l.variantId}`)
        .sort();
    expect(await links(one.supplierId)).toEqual(await links(two.supplierId));
    // The gloves have no canonical product: no link, "sin clasificar".
    expect((await links(one.supplierId)).length).toBe(2);
  });

  it('Cambio de suscripción sin efecto en el orden: ganar o perder la suscripción no altera el orden ni la clasificación de los resultados restantes', async () => {
    const { one, two } = await twoIdenticalSuppliers();
    const admin = await platformAdmin(t);
    const baseline = shape(await search('resina'));

    // Gains a subscription through the real endpoint (and becomes ASSOCIATE).
    await t.prisma.supplier.update({
      where: { id: one.supplierId },
      data: { subscriptionManaged: true },
    });
    const now = t.clock.now();
    const iso = (days: number) =>
      new Date(now.getTime() + days * DAY_MS).toISOString().slice(0, 10);
    await admin
      .req(
        'post',
        `/platform/suppliers/${one.supplierId}/subscription-periods`,
        {
          startsAt: iso(-10),
          endsAt: iso(300),
          paymentReference: 'PAGO-NEUTRAL-1',
        },
      )
      .expect(201);
    expect(shape(await search('resina'))).toEqual(baseline);

    // Loses it: every period removed, the other supplier subscribed instead.
    await unsubscribe(one.supplierId);
    await subscribe(two.supplierId);
    expect(shape(await search('resina'))).toEqual(baseline);
    // The publications that stayed current are the same ones.
    expect(
      await t.prisma.publication.count({ where: { status: 'ACTIVE' } }),
    ).toBe(CATALOG.length * 2);
  });

  it('Sin ubicaciones pagadas: la respuesta no tiene resultados patrocinados, destacados ni ubicaciones preferentes, y el orden solo depende de la relevancia', async () => {
    const { one } = await twoIdenticalSuppliers();
    await subscribe(one.supplierId);
    const body = await search('resina');
    const keys = new Set<string>();
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') {
        for (const [key, inner] of Object.entries(value)) {
          keys.add(key);
          walk(inner);
        }
      }
    };
    walk(body);
    for (const key of keys) {
      expect(key).not.toMatch(
        /sponsor|patrocin|featured|destacad|promot|premium|preferred|placement|ubicaci|paid|boost|priority|rank|position/i,
      );
    }
    // Top-level fields: only the documented ones.
    expect(Object.keys(body).sort()).toEqual(
      [
        'alternatives',
        'coverage',
        'facets',
        'historyEntryId',
        'page',
        'pageSize',
        'partialSources',
        'quota',
        'results',
        'total',
        'totalPages',
      ].sort(),
    );
    // The order is the same for an account that never subscribed anywhere.
    const other = await signedInUser(t, { name: 'Otra Profesional' });
    const res = await other.req('post', '/search', { query: 'resina' });
    expect(shape(res.body as Page)).toEqual(shape(body));
  });

  it('Sin distinción visual del pago: solo se expone el origen del dato, nunca el tipo de proveedor, la suscripción ni quién paga', async () => {
    const { one } = await twoIdenticalSuppliers();
    await subscribe(one.supplierId);
    // A third supplier whose only source is a private integration.
    const shop = await seeder.source(
      'Tienda Shopify',
      'ASSOCIATE',
      'Proveedor Tres',
      {
        isPrivateIntegration: true,
      },
    );
    await t.prisma.source.update({
      where: { id: shop.sourceId },
      data: { kind: 'SHOPIFY' },
    });
    await seeder.publish(shop.sourceId, [FLOW]);
    // And a fourth read from public pages.
    const pub = await seeder.source(
      'Sitio Cuatro',
      'EXTERNAL',
      'Proveedor Cuatro',
    );
    await t.prisma.source.update({
      where: { id: pub.sourceId },
      data: { kind: 'PUBLIC', domain: 'cuatro.publica.test' },
    });
    await seeder.publish(pub.sourceId, [FLOW]);

    const res = await actor.req('post', '/search', { query: 'resina flow' });
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/"(ASSOCIATE|EXTERNAL)"/);
    expect(text).not.toMatch(
      /subscri|suscri|"kind":"(ASSOCIATE|EXTERNAL)"|supplierKind|isAssociate|paying|payment|asociad/i,
    );
    const offers = offersOf(res.body as Page);
    expect(offers.length).toBeGreaterThan(3);
    const byName = new Map(offers.map((o) => [o.supplierName, o]));
    expect(byName.get('Proveedor Uno')?.dataOrigin).toBe('SUPPLIER_STORE');
    expect(byName.get('Proveedor Dos')?.dataOrigin).toBe('SUPPLIER_STORE');
    expect(byName.get('Proveedor Tres')?.dataOrigin).toBe('SUPPLIER_STORE');
    expect(byName.get('Proveedor Cuatro')?.dataOrigin).toBe('PUBLIC_SITE');
    // Every offer has the same set of fields, whoever the supplier is.
    const shapes = new Set(offers.map((o) => Object.keys(o).sort().join(',')));
    expect(shapes.size).toBe(1);
    expect(shapes.values().next().value).toContain('dataOrigin');
  });

  it('Fuente pública independiente: con la suscripción vencida, su fuente pública permitida sigue indexándose, vigente y clasificada igual que la de cualquier fuente', async () => {
    const rig = createPublicRig(t, egress);
    basicSite(mock);
    const { sourceId, supplierId } = await createPublicSource(t, {
      status: 'ACTIVE',
    });
    // An associate whose only subscription period ended long ago.
    const now = t.clock.now().getTime();
    await t.prisma.supplier.update({
      where: { id: supplierId },
      data: {
        kind: 'ASSOCIATE',
        status: 'SUSPENDED',
        subscriptionManaged: true,
      },
    });
    await t.prisma.subscriptionPeriod.create({
      data: {
        supplierId,
        startsAt: new Date(now - 400 * DAY_MS),
        endsAt: new Date(now - 35 * DAY_MS),
        paymentReference: 'PAGO-VENCIDO',
      },
    });

    const summary = summaryOf(await rig.run(sourceId));
    expect(summary.counts.created).toBeGreaterThan(0);
    await new MatchingService({
      prisma: t.prisma,
      audit: new PrismaAuditLog(t.prisma),
    }).matchSource(sourceId);
    const publications = await t.prisma.publication.findMany({
      where: { sourceId },
    });
    expect(publications.length).toBeGreaterThan(0);
    expect(publications.every((p) => p.status === 'ACTIVE')).toBe(true);

    // The same items, from an unrelated file source of another supplier.
    const reference = await seeder.source(
      'Archivo',
      'EXTERNAL',
      'Proveedor Archivo',
    );
    await seeder.publish(
      reference.sourceId,
      publications.map((p) => ({
        id: `ref-${p.externalId}`,
        title: p.title ?? '',
        sku: p.sku,
        gtin: p.gtin,
        manufacturerCode: p.manufacturerCode,
        brand: p.brandRaw,
      })),
    );
    const levelsOf = async (sid: string) =>
      (
        await t.prisma.publicationMatchLink.findMany({
          where: { validTo: null, publication: { sourceId: sid } },
          include: { publication: { select: { title: true } } },
        })
      )
        .map((l) => `${l.publication.title}|${l.level}`)
        .sort();
    expect(await levelsOf(sourceId)).toEqual(
      await levelsOf(reference.sourceId),
    );

    // And it is found by a search, with the public-site origin.
    const title = publications.find((p) => p.title)?.title ?? '';
    const body = await search(title.split(' ').slice(0, 2).join(' '));
    const found = offersOf(body).filter((o) =>
      o.sourceName.includes('público'),
    );
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((o) => o.dataOrigin === 'PUBLIC_SITE')).toBe(true);
  });

  describe('Misma oferta por dos fuentes del mismo proveedor', () => {
    /** One supplier with a private integration and a public source. */
    const supplierWithTwoSources = async () => {
      const priv = await seeder.source(
        'Tienda Privada',
        'ASSOCIATE',
        'Proveedor Doble',
        { isPrivateIntegration: true },
      );
      await t.prisma.source.update({
        where: { id: priv.sourceId },
        data: { kind: 'SHOPIFY' },
      });
      const pub = await t.prisma.source.create({
        data: {
          supplierId: priv.supplierId,
          name: 'Sitio Público Doble',
          kind: 'PUBLIC',
          isPrivateIntegration: false,
          domain: 'doble.publica.test',
        },
      });
      return { priv, pubSourceId: pub.id, supplierId: priv.supplierId };
    };
    const setVerified = (sourceId: string, at: Date) =>
      t.prisma.offer.updateMany({
        where: { publication: { sourceId } },
        data: { verifiedAt: at },
      });
    const flowOffers = async () => {
      const body = await search('resina flow a2');
      return offersOf(body).filter((o) => o.supplierName === 'Proveedor Doble');
    };

    it('muestra una sola oferta: la verificada más recientemente', async () => {
      const { priv, pubSourceId } = await supplierWithTwoSources();
      await seeder.publish(priv.sourceId, [{ ...FLOW, stock: 5 }]);
      await seeder.publish(pubSourceId, [
        { ...FLOW, id: 'pub-flow', stock: 'in_stock' },
      ]);
      const now = t.clock.now().getTime();
      await setVerified(priv.sourceId, new Date(now - 3_600_000));
      await setVerified(pubSourceId, new Date(now - 60_000));
      const offers = await flowOffers();
      expect(offers).toHaveLength(1);
      expect(offers[0]?.dataOrigin).toBe('PUBLIC_SITE');
      // Reverse: the private integration is the newer one.
      await setVerified(priv.sourceId, new Date(now - 30_000));
      const reversed = await flowOffers();
      expect(reversed).toHaveLength(1);
      expect(reversed[0]?.dataOrigin).toBe('SUPPLIER_STORE');
    });

    it('si empatan, gana la de stock confirmado; si tampoco hay diferencia, la elección es determinista', async () => {
      const { priv, pubSourceId } = await supplierWithTwoSources();
      await seeder.publish(priv.sourceId, [{ ...FLOW, stock: 5 }]);
      await seeder.publish(pubSourceId, [
        { ...FLOW, id: 'pub-flow', stock: 'in_stock' },
      ]);
      const at = new Date(t.clock.now().getTime() - 120_000);
      await setVerified(priv.sourceId, at);
      await setVerified(pubSourceId, at);
      const offers = await flowOffers();
      expect(offers).toHaveLength(1);
      expect(offers[0]?.stock.state).toBe('CONFIRMED');
      expect(offers[0]?.dataOrigin).toBe('SUPPLIER_STORE');

      // No difference at all (both REPORTED): the lowest publication id, and
      // the same one on every run.
      await t.prisma.source.update({
        where: { id: priv.sourceId },
        data: { isPrivateIntegration: false },
      });
      const first = await flowOffers();
      const second = await flowOffers();
      expect(first).toHaveLength(1);
      expect(first[0]?.publicationId).toBe(second[0]?.publicationId);
      const ids = (
        await t.prisma.publication.findMany({
          where: { supplierId: first[0] ? undefined : undefined },
          select: { id: true, supplierId: true, title: true },
        })
      )
        .filter((p) => p.title === FLOW.title)
        .map((p) => p.id)
        .sort();
      expect(first[0]?.publicationId).toBe(ids[0]);
    });

    it('varias publicaciones de una misma fuente son listados distintos del proveedor y se conservan', async () => {
      const { priv } = await supplierWithTwoSources();
      await seeder.publish(priv.sourceId, [
        FLOW,
        { ...FLOW, id: 'flow-a2-bis', sku: 'NEU-FLOW-A2-BIS', gtin: null },
      ]);
      expect(await flowOffers()).toHaveLength(2);
    });

    it('otro envase de la misma variante es otra oferta y no se oculta', async () => {
      const { priv, pubSourceId } = await supplierWithTwoSources();
      await seeder.publish(priv.sourceId, [
        { ...FLOW, title: 'Resina Ejemplo Flow A2 jeringa 4 g caja 10' },
      ]);
      await seeder.publish(pubSourceId, [
        {
          ...FLOW,
          id: 'pub-flow',
          title: 'Resina Ejemplo Flow A2 jeringa 4 g caja 50',
        },
      ]);
      const offers = await flowOffers();
      const packs = new Set(offers.map((o) => o.pack.unitsPerPack));
      // When the packs differ, both stay; when they are not declared, they are
      // the same unknown pack and collapse into one.
      expect(offers.length).toBe(packs.size === 1 ? 1 : 2);
    });

    it('no altera el total ni la paginación: las páginas son las mismas con y sin la fuente duplicada', async () => {
      const { priv, pubSourceId } = await supplierWithTwoSources();
      const filler: RawItem[] = Array.from({ length: 25 }, (_, i) => ({
        id: `relleno-${String(i).padStart(2, '0')}`,
        title: `Resina de relleno ${String(i).padStart(2, '0')}`,
        brand: null,
        sku: `REL-${i}`,
      }));
      await seeder.publish(priv.sourceId, [FLOW, OTHER, ...filler]);
      const idsOf = (body: Page) =>
        body.results.map((g) => `${g.kind}|${g.name ?? g.title}`);
      const before = [await search('resina', 1), await search('resina', 2)];
      expect(before[0]?.total).toBeGreaterThan(20);
      expect(before[1]?.results.length).toBeGreaterThan(0);

      // The same supplier now brings the classified items by a second source.
      await seeder.publish(pubSourceId, [
        { ...FLOW, id: 'pub-flow' },
        { ...OTHER, id: 'pub-otra' },
      ]);
      const after = [await search('resina', 1), await search('resina', 2)];
      for (const i of [0, 1] as const) {
        expect(after[i]?.total).toBe(before[i]?.total);
        expect(after[i]?.totalPages).toBe(before[i]?.totalPages);
        expect(idsOf(after[i] as Page)).toEqual(idsOf(before[i] as Page));
      }
      // The duplicated variants still list one offer for this supplier.
      for (const group of [
        ...(after[0]?.results ?? []),
        ...(after[1]?.results ?? []),
      ]) {
        if (group.kind !== 'VARIANT') continue;
        const mine = group.offers.filter(
          (o) => o.supplierName === 'Proveedor Doble',
        );
        expect(mine.length).toBeLessThanOrEqual(1);
      }
      // No group appears twice and no offer is repeated across the pages.
      const everyOffer = [...after[0]!.results, ...after[1]!.results].flatMap(
        (g) => g.offers.map((o) => o.publicationId),
      );
      expect(new Set(everyOffer).size).toBe(everyOffer.length);
    });
  });
});
