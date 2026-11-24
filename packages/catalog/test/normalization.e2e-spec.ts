import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  NORMALIZER_VERSION,
  effectiveNormalization,
  loadBrandDictionary,
  loadBrandDictionaryFromPath,
  parseBrandDictionaryFile,
} from '../src/index.js';
import {
  createHarness,
  createSource,
  fileItem,
  resetDatabase,
  type Harness,
} from './support/harness.js';

const h: Harness = createHarness();
let sourceId: string;

const brandsFile = (aliases: string[] = ['MEA']) =>
  parseBrandDictionaryFile(
    JSON.stringify({
      version: 1,
      brands: [
        { slug: 'marca-ejemplo-a', name: 'Marca Ejemplo A', aliases },
        { slug: 'marca-ejemplo-b', name: 'Marca Ejemplo B' },
      ],
    }),
  );

beforeEach(async () => {
  await resetDatabase(h.prisma);
  ({ sourceId } = await createSource(h.prisma));
  await loadBrandDictionary(h.prisma, brandsFile());
});
afterAll(() => h.close());

const only = () => h.prisma.publication.findFirstOrThrow();

describe('HU-025 Marca normalizada', () => {
  it.each([
    ['otra capitalización', 'MARCA EJEMPLO A'],
    ['alias registrado', 'mea'],
    ['sin tildes ni signos', 'marca-ejemplo a'],
  ])(
    'se asocia a la marca canónica y conserva el texto original (%s)',
    async (_name, raw) => {
      await h.sync(sourceId, [fileItem({ id: 'a', brand: raw })]);
      const publication = await only();
      const brand = await h.prisma.brand.findUniqueOrThrow({
        where: { slug: 'marca-ejemplo-a' },
      });
      expect(publication).toMatchObject({
        brandMatch: 'NORMALIZED',
        brandId: brand.id,
        brandRaw: raw,
      });
    },
  );
});

describe('HU-025 Marca desconocida', () => {
  it('queda «marca no normalizada», con su texto original, sin adivinar', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', brand: 'Marca Ejemplo Z' })]);
    expect(await only()).toMatchObject({
      brandMatch: 'UNNORMALIZED',
      brandId: null,
      brandRaw: 'Marca Ejemplo Z',
    });
  });

  it('una publicación sin marca queda no normalizada', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', brand: undefined })]);
    expect(await only()).toMatchObject({
      brandMatch: 'UNNORMALIZED',
      brandId: null,
      brandRaw: null,
    });
  });
});

describe('HU-025 Presentación completa y unidades convertidas', () => {
  it('«caja 50 carpules 1,8 ml» queda como caja, 50, carpule, 1,8 ml', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', title: 'Anestesia caja 50 carpules 1,8 ml' }),
    ]);
    const publication = await only();
    expect(publication).toMatchObject({
      packType: 'caja',
      unitsPerPack: 50,
      unitType: 'carpule',
      contentUnit: 'ML',
      needsReview: [],
      normalizerVersion: NORMALIZER_VERSION,
    });
    expect(publication.contentPerUnit?.toString()).toBe('1.8');
  });

  it('kg se convierte exactamente a g', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', title: 'Cemento caja x 10 0,3 kg' }),
    ]);
    const publication = await only();
    expect(publication.contentUnit).toBe('G');
    expect(publication.contentPerUnit?.toString()).toBe('300');
    expect(publication.unitsPerPack).toBe(10);
  });
});

describe('HU-025 Tamaño de envase no declarado', () => {
  it('queda desconocido (nunca 1) y señalado para revisión', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', title: 'Resina jeringa 4 g' }),
    ]);
    expect(await only()).toMatchObject({
      unitsPerPack: null,
      needsReview: ['UNKNOWN_PACK_SIZE'],
    });
  });
});

describe('HU-025 Presentación ambigua', () => {
  it('no se elige una interpretación: campos desconocidos y para revisión', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', title: 'Caja x 50 carpules x 100' }),
    ]);
    expect(await only()).toMatchObject({
      unitsPerPack: null,
      needsReview: ['AMBIGUOUS_PRESENTATION'],
    });
  });
});

describe('HU-025 Original intacto y renormalizable', () => {
  it('recalcula la normalización desde el original sin cambiar las versiones', async () => {
    // Imported before the brand "Marca Ejemplo B" was in the dictionary.
    await h.sync(sourceId, [
      fileItem({ id: 'a', brand: 'Ejemplo B Dental', title: 'Guantes x 100' }),
    ]);
    const before = await only();
    expect(before.brandMatch).toBe('UNNORMALIZED');
    const versionsBefore = await h.prisma.publicationVersion.findMany({
      orderBy: { id: 'asc' },
    });

    // The dictionary (a rule input) changes; renormalize from the stored original.
    await loadBrandDictionary(
      h.prisma,
      parseBrandDictionaryFile(
        JSON.stringify({
          version: 1,
          brands: [
            {
              slug: 'marca-ejemplo-a',
              name: 'Marca Ejemplo A',
              aliases: ['MEA'],
            },
            {
              slug: 'marca-ejemplo-b',
              name: 'Marca Ejemplo B',
              aliases: ['Ejemplo B Dental'],
            },
          ],
        }),
      ),
    );
    const result = await h.renormalization.renormalize();
    expect(result).toEqual({ processed: 1, changed: 1 });

    const after = await only();
    expect(after.brandMatch).toBe('NORMALIZED');
    expect(after.brandRaw).toBe('Ejemplo B Dental');
    const versionsAfter = await h.prisma.publicationVersion.findMany({
      orderBy: { id: 'asc' },
    });
    expect(versionsAfter).toEqual(versionsBefore);
  });

  it('un cambio de reglas (nueva versión del normalizador) se recalcula; el original no cambia', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', title: 'Anestesia caja 50 carpules 1,8 ml' }),
    ]);
    // Simulate rows produced by older, worse rules.
    await h.prisma.publication.updateMany({
      data: {
        packType: null,
        unitsPerPack: null,
        normalizerVersion: '0.0.1',
        needsReview: ['UNKNOWN_PACK_SIZE'],
      },
    });
    const versionsBefore = await h.prisma.publicationVersion.findMany();

    expect(await h.renormalization.renormalize()).toEqual({
      processed: 1,
      changed: 1,
    });

    expect(await only()).toMatchObject({
      packType: 'caja',
      unitsPerPack: 50,
      normalizerVersion: NORMALIZER_VERSION,
      needsReview: [],
    });
    expect(await h.prisma.publicationVersion.findMany()).toEqual(
      versionsBefore,
    );
    // Running it again changes nothing.
    expect(await h.renormalization.renormalize()).toEqual({
      processed: 1,
      changed: 0,
    });
  });

  it('reimportar contenido sin cambios con reglas viejas renormaliza sin crear versión', async () => {
    const item = fileItem({
      id: 'a',
      title: 'Anestesia caja 50 carpules 1,8 ml',
    });
    await h.sync(sourceId, [item]);
    await h.prisma.publication.updateMany({
      data: { unitsPerPack: null, normalizerVersion: '0.0.1' },
    });
    await h.sync(sourceId, [item]);
    expect(await only()).toMatchObject({
      unitsPerPack: 50,
      normalizerVersion: NORMALIZER_VERSION,
    });
    expect(await h.prisma.publicationVersion.count()).toBe(1);
  });

  it('puede limitarse a una fuente', async () => {
    const other = await createSource(h.prisma);
    await h.sync(sourceId, [fileItem({ id: 'a' })]);
    await h.sync(other.sourceId, [fileItem({ id: 'b' })]);
    expect(await h.renormalization.renormalize({ sourceId })).toMatchObject({
      processed: 1,
    });
  });
});

describe('HU-025 Corrección manual prevalece', () => {
  it('la renormalización automática y las reimportaciones mantienen la corrección', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', title: 'Guantes talla M' })]);
    const initial = await only();
    expect(initial.needsReview).toEqual(['UNKNOWN_PACK_SIZE']);
    const brand = await h.prisma.brand.findUniqueOrThrow({
      where: { slug: 'marca-ejemplo-b' },
    });

    // A reviewer's correction (HU-029 will write these columns).
    await h.prisma.publication.update({
      where: { id: initial.id },
      data: {
        overrideUnitsPerPack: 100,
        overrideBrandId: brand.id,
        overridePackType: 'caja',
      },
    });

    await h.renormalization.renormalize();
    // The content changes at the source: automatic columns refresh, overrides stay.
    await h.sync(sourceId, [
      fileItem({ id: 'a', title: 'Guantes talla L x 50' }),
    ]);

    const publication = await only();
    expect(publication.unitsPerPack).toBe(50); // automatic result follows the new original
    expect(publication).toMatchObject({
      overrideUnitsPerPack: 100,
      overrideBrandId: brand.id,
      overridePackType: 'caja',
    });
    const effective = effectiveNormalization(
      {
        brandId: publication.brandId,
        packType: publication.packType,
        unitsPerPack: publication.unitsPerPack,
        unitType: publication.unitType,
        contentPerUnit: publication.contentPerUnit?.toString() ?? null,
        contentUnit: publication.contentUnit,
      },
      {
        brandId: publication.overrideBrandId,
        packType: publication.overridePackType,
        unitsPerPack: publication.overrideUnitsPerPack,
        unitType: publication.overrideUnitType,
        contentPerUnit: publication.overrideContentPerUnit?.toString() ?? null,
        contentUnit: publication.overrideContentUnit,
      },
    );
    expect(effective).toMatchObject({
      unitsPerPack: 100,
      brandId: brand.id,
      packType: 'caja',
    });
  });
});

describe('HU-025 Diccionario de marcas versionado', () => {
  it('el cargador es idempotente', async () => {
    const first = await loadBrandDictionary(
      h.prisma,
      brandsFile(['MEA', 'M.E.A.']),
    );
    const second = await loadBrandDictionary(
      h.prisma,
      brandsFile(['MEA', 'M.E.A.']),
    );
    expect(second).toEqual(first);
    expect(await h.prisma.brand.count()).toBe(2);
    expect(await h.prisma.brandAlias.count()).toBe(2);
  });

  it('quita los alias que ya no están en el archivo', async () => {
    await loadBrandDictionary(h.prisma, brandsFile(['MEA', 'OTRO']));
    expect(await h.prisma.brandAlias.count()).toBe(2);
    const result = await loadBrandDictionary(h.prisma, brandsFile(['MEA']));
    expect(result.aliasesRemoved).toBe(1);
    expect(await h.prisma.brandAlias.count()).toBe(1);
  });

  it('carga el archivo versionado del repositorio', async () => {
    const path = new URL('../../../data/catalog/brands.json', import.meta.url)
      .pathname;
    const result = await loadBrandDictionaryFromPath(h.prisma, path);
    expect(result.brands).toBeGreaterThanOrEqual(2);
    expect(
      await h.prisma.brand.findUnique({ where: { slug: 'marca-ejemplo-a' } }),
    ).not.toBeNull();
  });
});
