import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CurrencyMismatchError,
  comparePrices,
  effectiveNormalization,
  pricePerUnit,
} from '../src/index.js';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileImportFeed } from '../src/index.js';
import {
  createHarness,
  createSource,
  fileItem,
  resetDatabase,
  type Harness,
} from './support/harness.js';

const h: Harness = createHarness();
let sourceId: string;

beforeEach(async () => {
  await resetDatabase(h.prisma);
  h.clock.set('2026-11-23T12:00:00.000Z');
  ({ sourceId } = await createSource(h.prisma));
});
afterAll(() => h.close());

const offerOf = async (externalId = 'a') => {
  const publication = await h.prisma.publication.findFirstOrThrow({
    where: { externalId },
  });
  return h.prisma.offer.findUniqueOrThrow({
    where: { publicationId: publication.id },
    include: { history: { orderBy: { validTo: 'asc' } } },
  });
};

describe('HU-028 Oferta completa', () => {
  it('guarda precio exacto, moneda ISO, base por envase, fecha de verificación y stock informado', async () => {
    await h.sync(sourceId, [
      fileItem({
        id: 'a',
        price: '12990.5',
        currency: 'USD',
        stock: 7,
        priceIncludesTax: true,
      }),
    ]);
    const offer = await offerOf();
    expect(offer.price?.toString()).toBe('12990.5');
    expect(offer).toMatchObject({
      currency: 'USD',
      currencyDeclared: null,
      priceBasis: 'PACK',
      taxStatus: 'INCLUDED',
      stockReported: '7',
      stockState: 'IN_STOCK',
      verifiedAt: new Date('2026-11-23T12:00:00.000Z'),
    });
  });

  it('un precio con decimales exactos no se redondea', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', price: '19.99', currency: 'USD' }),
    ]);
    expect((await offerOf()).price?.toString()).toBe('19.99');
  });

  it('actualiza la fecha de verificación en cada sincronización', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a' })]);
    h.clock.advanceMinutes(90);
    await h.sync(sourceId, [fileItem({ id: 'a' })]);
    expect((await offerOf()).verifiedAt).toEqual(
      new Date('2026-11-23T13:30:00.000Z'),
    );
  });
});

describe('HU-028 Precio por unidad solo si es exacto', () => {
  const effectiveUnits = async () => {
    const p = await h.prisma.publication.findFirstOrThrow();
    return effectiveNormalization(
      {
        brandId: p.brandId,
        packType: p.packType,
        unitsPerPack: p.unitsPerPack,
        unitType: p.unitType,
        contentPerUnit: null,
        contentUnit: null,
      },
      {
        brandId: null,
        packType: null,
        unitsPerPack: p.overrideUnitsPerPack,
        unitType: null,
        contentPerUnit: null,
        contentUnit: null,
      },
    ).unitsPerPack;
  };

  it('divide el precio por las unidades por envase sin redondeos intermedios', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', title: 'Guantes caja x 3', price: '10000' }),
    ]);
    const offer = await offerOf();
    expect(
      pricePerUnit(offer.price?.toString() ?? null, await effectiveUnits()),
    ).toBe('3333.333333333333333333333333333333333333');
  });

  it('si las unidades por envase son desconocidas, el precio por unidad no se calcula', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', title: 'Guantes talla M', price: '10000' }),
    ]);
    const offer = await offerOf();
    expect(await effectiveUnits()).toBeNull();
    expect(
      pricePerUnit(offer.price?.toString() ?? null, await effectiveUnits()),
    ).toBeNull();
  });

  it('una corrección manual de las unidades habilita el cálculo', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', title: 'Guantes talla M', price: '10000' }),
    ]);
    await h.prisma.publication.updateMany({
      data: { overrideUnitsPerPack: 8 },
    });
    const offer = await offerOf();
    expect(
      pricePerUnit(offer.price?.toString() ?? null, await effectiveUnits()),
    ).toBe('1250');
  });
});

describe('HU-028 Precio ausente o cero', () => {
  it.each([
    ['ausente', undefined],
    ['cero', 0],
    ['cero en texto', '0.00'],
    ['negativo', -10],
  ])(
    'precio %s: la oferta queda con precio desconocido',
    async (_name, price) => {
      await h.sync(sourceId, [fileItem({ id: 'a', price })]);
      const offer = await offerOf();
      expect(offer.price).toBeNull();
      // The rest of the declared data is kept.
      expect(offer.currency).toBe('CLP');
    },
  );

  it('el precio desconocido no genera un precio por unidad', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', price: 0, title: 'Guantes x 10' }),
    ]);
    expect(
      pricePerUnit((await offerOf()).price?.toString() ?? null, 10),
    ).toBeNull();
  });
});

describe('HU-028 Impuestos según la fuente', () => {
  it.each([
    ['incluye IVA', { priceIncludesTax: true }, 'INCLUDED'],
    ['no incluye IVA', { priceIncludesTax: false }, 'EXCLUDED'],
    ['no lo declara', { priceIncludesTax: undefined }, 'UNKNOWN'],
  ])('%s', async (_name, change, expected) => {
    await h.sync(sourceId, [fileItem({ id: 'a', ...change })]);
    expect((await offerOf()).taxStatus).toBe(expected);
  });
});

describe('HU-028 Moneda sin conversión', () => {
  it('guarda la moneda como se declara y no convierte', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', price: '100', currency: 'CLP' }),
      fileItem({ id: 'b', price: '100', currency: 'usd' }),
    ]);
    expect((await offerOf('a')).currency).toBe('CLP');
    expect((await offerOf('b')).currency).toBe('USD');
    expect((await offerOf('b')).price?.toString()).toBe('100');
  });

  it('solo se comparan precios de la misma moneda', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', price: '100', currency: 'CLP' }),
      fileItem({ id: 'b', price: '90', currency: 'USD' }),
      fileItem({ id: 'c', price: '120', currency: 'CLP' }),
    ]);
    const [a, b, c] = [
      await offerOf('a'),
      await offerOf('b'),
      await offerOf('c'),
    ];
    const money = (o: typeof a) => ({
      amount: o.price!.toString(),
      currency: o.currency,
    });
    expect(comparePrices(money(a), money(c))).toBe(-1);
    expect(() => comparePrices(money(a), money(b))).toThrow(
      CurrencyMismatchError,
    );
  });

  it('una moneda que no es ISO se marca y queda sin código', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', currency: 'pesos chilenos' })]);
    expect(await offerOf()).toMatchObject({
      currency: null,
      currencyDeclared: 'pesos chilenos',
    });
  });

  it('una moneda ausente queda desconocida', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', currency: undefined })]);
    expect(await offerOf()).toMatchObject({
      currency: null,
      currencyDeclared: null,
    });
  });
});

describe('HU-028 Despacho desconocido', () => {
  it('es nulo («por confirmar con el proveedor») salvo que la fuente lo declare', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a' }),
      fileItem({ id: 'b', shipping: 'Despacho gratis sobre $50.000' }),
    ]);
    expect((await offerOf('a')).shipping).toBeNull();
    expect((await offerOf('b')).shipping).toBe('Despacho gratis sobre $50.000');
  });
});

describe('HU-028 Historial de la oferta', () => {
  it('un cambio de precio conserva el valor anterior con su fecha y la oferta vigente muestra el nuevo', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', price: '10000' })]);
    h.clock.advanceMinutes(60);
    await h.sync(sourceId, [fileItem({ id: 'a', price: '11000' })]);

    const offer = await offerOf();
    expect(offer.price?.toString()).toBe('11000');
    expect(offer.validFrom).toEqual(new Date('2026-11-23T13:00:00.000Z'));
    expect(offer.history).toHaveLength(1);
    expect(offer.history[0]).toMatchObject({
      currency: 'CLP',
      validFrom: new Date('2026-11-23T12:00:00.000Z'),
      validTo: new Date('2026-11-23T13:00:00.000Z'),
    });
    expect(offer.history[0]!.price?.toString()).toBe('10000');
  });

  it('un cambio de stock se registra', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', stock: 10 })]);
    h.clock.advanceMinutes(30);
    await h.sync(sourceId, [fileItem({ id: 'a', stock: 0 })]);
    const offer = await offerOf();
    expect(offer).toMatchObject({
      stockReported: '0',
      stockState: 'OUT_OF_STOCK',
    });
    expect(offer.history[0]).toMatchObject({
      stockReported: '10',
      stockState: 'IN_STOCK',
    });
  });

  it('un cambio de situación de impuestos se registra', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', priceIncludesTax: undefined }),
    ]);
    h.clock.advanceMinutes(30);
    await h.sync(sourceId, [fileItem({ id: 'a', priceIncludesTax: true })]);
    const offer = await offerOf();
    expect(offer.taxStatus).toBe('INCLUDED');
    expect(offer.history[0]!.taxStatus).toBe('UNKNOWN');
  });

  it('sin cambios no se escribe historial, solo se actualiza la verificación', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a' })]);
    h.clock.advanceMinutes(30);
    await h.sync(sourceId, [fileItem({ id: 'a' })]);
    const offer = await offerOf();
    expect(offer.history).toHaveLength(0);
    expect(offer.validFrom).toEqual(new Date('2026-11-23T12:00:00.000Z'));
    expect(offer.verifiedAt).toEqual(new Date('2026-11-23T12:30:00.000Z'));
  });

  it('un cambio solo de despacho no escribe historial', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', shipping: undefined })]);
    await h.sync(sourceId, [fileItem({ id: 'a', shipping: 'Gratis' })]);
    const offer = await offerOf();
    expect(offer.shipping).toBe('Gratis');
    expect(offer.history).toHaveLength(0);
  });

  it('varios cambios dejan una cadena continua de períodos', async () => {
    for (const price of ['100', '110', '120']) {
      await h.sync(sourceId, [fileItem({ id: 'a', price })]);
      h.clock.advanceMinutes(10);
    }
    const offer = await offerOf();
    expect(offer.price?.toString()).toBe('120');
    expect(offer.history.map((e) => e.price?.toString())).toEqual([
      '100',
      '110',
    ]);
    expect(offer.history[0]!.validTo).toEqual(offer.history[1]!.validFrom);
    expect(offer.history[1]!.validTo).toEqual(offer.validFrom);
    expect(offer.history.every((e) => e.syncRunId !== null)).toBe(true);
  });

  it('pasar de precio conocido a desconocido también queda en el historial', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', price: '100' })]);
    await h.sync(sourceId, [fileItem({ id: 'a', price: 0 })]);
    const offer = await offerOf();
    expect(offer.price).toBeNull();
    expect(offer.history[0]!.price?.toString()).toBe('100');
  });
});

describe('HU-028 Precio ambiguo', () => {
  const publicationOf = (externalId: string) =>
    h.prisma.publication.findFirstOrThrow({ where: { externalId } });

  it.each([
    ['«12.990» en CLP', '12.990', 'CLP'],
    ['12.5 (número) en CLP', 12.5, 'CLP'],
    ['«$12.990»', '$12.990', 'CLP'],
    ['«12,990»', '12,990', 'CLP'],
    ['19.999 en USD', 19.999, 'USD'],
  ])(
    '%s: precio desconocido y publicación para revisión',
    async (_name, price, currency) => {
      await h.sync(sourceId, [fileItem({ id: 'a', price, currency })]);
      expect((await offerOf()).price).toBeNull();
      expect((await publicationOf('a')).needsReview).toContain(
        'AMBIGUOUS_PRICE',
      );
    },
  );

  it.each([
    ['12990 (número) en CLP', 12990, 'CLP', '12990'],
    ['«12990» en CLP', '12990', 'CLP', '12990'],
    ['19.99 en USD', 19.99, 'USD', '19.99'],
  ])(
    '%s: precio exacto, sin revisión',
    async (_name, price, currency, expected) => {
      await h.sync(sourceId, [fileItem({ id: 'a', price, currency })]);
      expect((await offerOf()).price?.toString()).toBe(expected);
      expect((await publicationOf('a')).needsReview).not.toContain(
        'AMBIGUOUS_PRICE',
      );
    },
  );

  it('la razón se conserva al renormalizar y se limpia cuando la fuente corrige el precio', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', price: '12.990' })]);
    await h.renormalization.renormalize();
    expect((await publicationOf('a')).needsReview).toContain('AMBIGUOUS_PRICE');

    await h.sync(sourceId, [fileItem({ id: 'a', price: '12990' })]);
    expect((await publicationOf('a')).needsReview).not.toContain(
      'AMBIGUOUS_PRICE',
    );
    expect((await offerOf()).price?.toString()).toBe('12990');
  });

  it('un precio ambiguo que antes era conocido queda desconocido y lo registra el historial', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', price: '12990' })]);
    await h.sync(sourceId, [fileItem({ id: 'a', price: '12.990' })]);
    const offer = await offerOf();
    expect(offer.price).toBeNull();
    expect(offer.history[0]!.price?.toString()).toBe('12990');
  });

  it('a través de la importación de archivo (FILE_IMPORT)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'catalog-price-'));
    const path = join(dir, 'items.json');
    const base = {
      url: 'https://tienda.example.test/p',
      title: 'Guantes caja x 100',
      currency: 'CLP',
    };
    await writeFile(
      path,
      JSON.stringify([
        { ...base, id: 'str-miles', price: '12.990' },
        { ...base, id: 'str-simbolo', price: '$12.990' },
        { ...base, id: 'str-coma', price: '12,990' },
        { ...base, id: 'num-decimal', price: 12.5 },
        { ...base, id: 'num-entero', price: 12990 },
        { ...base, id: 'str-entero', price: '12990' },
        { ...base, id: 'usd-ok', price: 19.99, currency: 'USD' },
        { ...base, id: 'usd-3dec', price: 19.999, currency: 'USD' },
      ]),
    );
    const summary = await h.ingestion.runSync(
      sourceId,
      new FileImportFeed(path),
    );
    expect(summary).toMatchObject({ status: 'COMPLETED' });

    const prices: Record<string, string | null> = {};
    const review: Record<string, boolean> = {};
    for (const id of [
      'str-miles',
      'str-simbolo',
      'str-coma',
      'num-decimal',
      'num-entero',
      'str-entero',
      'usd-ok',
      'usd-3dec',
    ]) {
      prices[id] = (await offerOf(id)).price?.toString() ?? null;
      review[id] = (await publicationOf(id)).needsReview.includes(
        'AMBIGUOUS_PRICE',
      );
    }
    expect(prices).toEqual({
      'str-miles': null,
      'str-simbolo': null,
      'str-coma': null,
      'num-decimal': null,
      'num-entero': '12990',
      'str-entero': '12990',
      'usd-ok': '19.99',
      'usd-3dec': null,
    });
    expect(review).toEqual({
      'str-miles': true,
      'str-simbolo': true,
      'str-coma': true,
      'num-decimal': true,
      'num-entero': false,
      'str-entero': false,
      'usd-ok': false,
      'usd-3dec': true,
    });
  });
});
