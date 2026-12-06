import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { IngestionService, sanitizeDescription } from '../src/index.js';
import {
  InMemoryFeed,
  createHarness,
  createSource,
  fileItem,
  resetDatabase,
  type Harness,
} from './support/harness.js';

const h: Harness = createHarness();
let supplierId: string;
let sourceId: string;

beforeEach(async () => {
  await resetDatabase(h.prisma);
  h.clock.set('2026-11-23T12:00:00.000Z');
  ({ supplierId, sourceId } = await createSource(h.prisma));
});
afterAll(() => h.close());

const publications = () =>
  h.prisma.publication.findMany({ orderBy: { externalId: 'asc' } });
const versionsOf = (publicationId: string) =>
  h.prisma.publicationVersion.findMany({
    where: { publicationId },
    orderBy: { createdAt: 'asc' },
  });

describe('HU-024 Importación de una publicación nueva', () => {
  it('guarda proveedor, fuente, id externo, SKU, URL, título, marca, fecha y contenido original completo', async () => {
    const item = fileItem({
      id: 'ext-77',
      sku: 'SKU-77',
      url: 'https://tienda.example.test/p/77',
      title: 'Anestesia caja 50 carpules 1,8 ml',
      brand: 'Marca Ejemplo A',
      description: '<p>Descripción <script>alert(1)</script></p>',
      extra: { nested: [1, 2, { deep: true }] },
    });
    const summary = await h.sync(sourceId, [item]);
    expect(summary).toMatchObject({ status: 'COMPLETED', complete: true });
    expect(summary.counts).toMatchObject({
      itemsSeen: 1,
      created: 1,
      versions: 1,
    });

    const [publication] = await publications();
    expect(publication).toMatchObject({
      supplierId,
      sourceId,
      externalId: 'ext-77',
      sku: 'SKU-77',
      url: 'https://tienda.example.test/p/77',
      title: 'Anestesia caja 50 carpules 1,8 ml',
      brandRaw: 'Marca Ejemplo A',
      status: 'ACTIVE',
      invalidReason: null,
      firstImportedAt: new Date('2026-11-23T12:00:00.000Z'),
    });
    const versions = await versionsOf(publication!.id);
    expect(versions).toHaveLength(1);
    // The original arrives exactly as it came, scripts included (stored as data).
    expect(versions[0]!.raw).toEqual(item.raw);
  });
});

describe('HU-024 Reimportación idempotente', () => {
  it('actualiza la misma publicación y no crea un duplicado', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a' }),
      fileItem({ id: 'b', title: 'Otro x 10' }),
    ]);
    const before = await publications();
    h.clock.advanceMinutes(60);
    const summary = await h.sync(sourceId, [
      fileItem({ id: 'a' }),
      fileItem({ id: 'b', title: 'Otro x 10' }),
    ]);
    const after = await publications();

    expect(after.map((p) => p.id)).toEqual(before.map((p) => p.id));
    expect(after).toHaveLength(2);
    expect(summary.counts).toMatchObject({
      created: 0,
      unchanged: 2,
      versions: 0,
    });
    // lastSeen moved: the same rows were updated.
    expect(after[0]!.lastSeenAt.getTime()).toBeGreaterThan(
      before[0]!.lastSeenAt.getTime(),
    );
    expect(await h.prisma.offer.count()).toBe(2);
  });

  it('el mismo externalId en otra fuente es otra publicación', async () => {
    const other = await createSource(h.prisma, { supplierId });
    await h.sync(sourceId, [fileItem({ id: 'same' })]);
    await h.sync(other.sourceId, [fileItem({ id: 'same' })]);
    expect(await h.prisma.publication.count()).toBe(2);
  });

  it('un id repetido dentro de la misma corrida no duplica', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'dup' }),
      fileItem({ id: 'dup', price: '15000' }),
    ]);
    expect(await h.prisma.publication.count()).toBe(1);
    const [publication] = await publications();
    expect(await versionsOf(publication!.id)).toHaveLength(2);
  });
});

describe('HU-024 Original inmutable con historial', () => {
  it('guarda una nueva versión cuando el contenido cambia y conserva las anteriores', async () => {
    const v1 = fileItem({ id: 'a', title: 'Título 1 x 10' });
    const v2 = fileItem({ id: 'a', title: 'Título 2 x 10' });
    await h.sync(sourceId, [v1]);
    h.clock.advanceMinutes(10);
    const summary = await h.sync(sourceId, [v2]);
    expect(summary.counts).toMatchObject({ updated: 1, versions: 1 });

    const [publication] = await publications();
    expect(publication!.title).toBe('Título 2 x 10');
    const versions = await versionsOf(publication!.id);
    expect(versions.map((v) => v.raw)).toEqual([v1.raw, v2.raw]);
  });

  it('si el contenido no cambió, no se crea una versión nueva', async () => {
    const item = fileItem({ id: 'a' });
    await h.sync(sourceId, [item]);
    await h.sync(sourceId, [item]);
    // Same content with the keys in another order is still the same content.
    const reordered = {
      ...item,
      raw: Object.fromEntries(Object.entries(item.raw as object).reverse()),
    } as typeof item;
    await h.sync(sourceId, [reordered]);
    const [publication] = await publications();
    expect(await versionsOf(publication!.id)).toHaveLength(1);
  });

  it('volver a un contenido anterior crea una nueva versión (el historial es lineal)', async () => {
    const a = fileItem({ id: 'a', title: 'A x 10' });
    const b = fileItem({ id: 'a', title: 'B x 10' });
    await h.sync(sourceId, [a]);
    await h.sync(sourceId, [b]);
    await h.sync(sourceId, [a]);
    const [publication] = await publications();
    expect(await versionsOf(publication!.id)).toHaveLength(3);
  });
});

describe('HU-024 Publicación que desaparece de la fuente', () => {
  it('pasa a MISSING_AT_SOURCE tras una sincronización completa y exitosa, sin borrarse', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a' }), fileItem({ id: 'b' })]);
    const summary = await h.sync(sourceId, [fileItem({ id: 'a' })]);
    expect(summary).toMatchObject({ status: 'COMPLETED', complete: true });
    expect(summary.counts.missing).toBe(1);

    const [a, b] = await publications();
    expect(a!.status).toBe('ACTIVE');
    expect(b!.status).toBe('MISSING_AT_SOURCE');
    expect(await versionsOf(b!.id)).toHaveLength(1);
    expect(
      await h.prisma.offer.count({ where: { publicationId: b!.id } }),
    ).toBe(1);
  });

  it('si reaparece en una sincronización posterior, vuelve a ACTIVE', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a' }), fileItem({ id: 'b' })]);
    await h.sync(sourceId, [fileItem({ id: 'a' })]);
    await h.sync(sourceId, [fileItem({ id: 'a' }), fileItem({ id: 'b' })]);
    const [, b] = await publications();
    expect(b!.status).toBe('ACTIVE');
    expect(await versionsOf(b!.id)).toHaveLength(1);
  });

  it('solo afecta a la fuente sincronizada', async () => {
    const other = await createSource(h.prisma, { supplierId });
    await h.sync(sourceId, [fileItem({ id: 'a' })]);
    await h.sync(other.sourceId, [fileItem({ id: 'z' })]);
    await h.sync(sourceId, []);
    const rows = await publications();
    expect(rows.find((p) => p.externalId === 'a')!.status).toBe(
      'MISSING_AT_SOURCE',
    );
    expect(rows.find((p) => p.externalId === 'z')!.status).toBe('ACTIVE');
  });
});

describe('HU-024 Sincronización fallida o parcial', () => {
  beforeEach(async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a' }),
      fileItem({ id: 'b' }),
      fileItem({ id: 'c' }),
    ]);
  });

  it('una sincronización que falla no marca ninguna publicación como MISSING_AT_SOURCE', async () => {
    // The feed delivered "a" and "x" and then died: it must not look like
    // "b" and "c" vanished, and what was delivered is kept.
    const failing = await h.sync(
      sourceId,
      [fileItem({ id: 'a' }), fileItem({ id: 'x' }), fileItem({ id: 'y' })],
      { failAfterBatches: 2, batchSize: 1 },
    );
    expect(failing).toMatchObject({
      status: 'FAILED',
      complete: false,
      errorCode: 'Error',
    });
    const rows = await publications();
    expect(rows.filter((p) => p.status === 'MISSING_AT_SOURCE')).toHaveLength(
      0,
    );
    expect(rows.map((p) => p.externalId)).toEqual(['a', 'b', 'c', 'x']);
    const run = await h.prisma.syncRun.findUniqueOrThrow({
      where: { id: failing.runId },
    });
    expect(run).toMatchObject({ status: 'FAILED', missing: 0, itemsSeen: 2 });
  });

  it('una sincronización incompleta (parcial) no marca ninguna publicación como MISSING_AT_SOURCE', async () => {
    const summary = await h.sync(sourceId, [fileItem({ id: 'a' })], {
      complete: false,
    });
    expect(summary).toMatchObject({ status: 'PARTIAL', complete: false });
    const rows = await publications();
    expect(rows.every((p) => p.status === 'ACTIVE')).toBe(true);
    const run = await h.prisma.syncRun.findUniqueOrThrow({
      where: { id: summary.runId },
    });
    expect(run).toMatchObject({
      status: 'PARTIAL',
      complete: false,
      missing: 0,
    });
  });

  it('una fuente ilegible falla sin tocar nada', async () => {
    const summary = await h.ingestion.runSync(sourceId, {
      open: () => Promise.reject(new Error('boom')),
    });
    expect(summary.status).toBe('FAILED');
    expect((await publications()).every((p) => p.status === 'ACTIVE')).toBe(
      true,
    );
  });

  it('cada lote es atómico: el ítem que falla se aísla y el resto del lote se guarda', async () => {
    const poison = fileItem({ id: 'poison', title: 'Bad \u0000 x 10' });
    const batched = createHarness(2);
    try {
      const summary = await batched.ingestion.runSync(
        sourceId,
        new InMemoryFeed([
          fileItem({ id: 'n1' }),
          fileItem({ id: 'n2' }),
          fileItem({ id: 'n3' }),
          poison,
        ]),
      );
      // The poison item cannot be stored: it is recorded with its code and the
      // others of its batch are saved one by one (HU-036).
      expect(summary).toMatchObject({
        status: 'COMPLETED',
        errors: 1,
        errorCodes: { ITEM_PROCESSING_FAILED: 1 },
      });
      const ids = (await publications()).map((p) => p.externalId);
      expect(ids).toEqual(['a', 'b', 'c', 'n1', 'n2', 'n3']);
      // With an item error nothing is declared missing, so a, b and c stay.
      expect((await publications()).every((p) => p.status === 'ACTIVE')).toBe(
        true,
      );
    } finally {
      await batched.close();
    }
  });

  it('una corrida abandonada (RUNNING) se cierra como FAILED al iniciar la siguiente', async () => {
    const stale = await h.prisma.syncRun.create({
      data: { sourceId, status: 'RUNNING' },
    });
    await h.sync(sourceId, [fileItem({ id: 'a' })]);
    const row = await h.prisma.syncRun.findUniqueOrThrow({
      where: { id: stale.id },
    });
    expect(row).toMatchObject({ status: 'FAILED', errorCode: 'ABANDONED' });
  });

  it('una fuente inexistente se rechaza', async () => {
    await expect(
      h.ingestion.runSync(
        '00000000-0000-4000-8000-000000000000',
        new InMemoryFeed([]),
      ),
    ).rejects.toThrow(/does not exist/);
  });
});

describe('HU-024 Proveedor suspendido o vencido', () => {
  it('las publicaciones de integraciones privadas pasan a NOT_CURRENT y se conservan', async () => {
    const priv = await createSource(h.prisma, {
      supplierId,
      isPrivateIntegration: true,
      name: 'Privada',
    });
    const pub = await createSource(h.prisma, {
      supplierId,
      kind: 'PUBLIC',
      name: 'Pública',
    });
    await h.sync(priv.sourceId, [
      fileItem({ id: 'p1' }),
      fileItem({ id: 'p2' }),
    ]);
    await h.sync(pub.sourceId, [fileItem({ id: 'w1' })]);

    const result = await h.suspension.suspend(supplierId);
    expect(result.publicationsMarked).toBe(2);

    const supplier = await h.prisma.supplier.findUniqueOrThrow({
      where: { id: supplierId },
    });
    expect(supplier.status).toBe('SUSPENDED');
    const rows = await publications();
    expect(
      rows.filter((p) => p.sourceId === priv.sourceId).map((p) => p.status),
    ).toEqual(['NOT_CURRENT', 'NOT_CURRENT']);
    // Public sources are not affected; nothing is deleted.
    expect(rows.find((p) => p.externalId === 'w1')!.status).toBe('ACTIVE');
    expect(await h.prisma.publicationVersion.count()).toBe(3);
    expect(await h.prisma.offer.count()).toBe(3);
  });

  it('la suspensión es idempotente', async () => {
    const priv = await createSource(h.prisma, {
      supplierId,
      isPrivateIntegration: true,
    });
    await h.sync(priv.sourceId, [fileItem({ id: 'p1' })]);
    await h.suspension.suspend(supplierId);
    const again = await h.suspension.suspend(supplierId);
    expect(again.publicationsMarked).toBe(0);
    expect((await publications())[0]!.status).toBe('NOT_CURRENT');
  });

  it('una sincronización posterior no las devuelve a ACTIVE mientras esté suspendido', async () => {
    const priv = await createSource(h.prisma, {
      supplierId,
      isPrivateIntegration: true,
    });
    await h.sync(priv.sourceId, [fileItem({ id: 'p1' })]);
    await h.suspension.suspend(supplierId);
    await h.sync(priv.sourceId, [fileItem({ id: 'p1' })]);
    await h.sync(priv.sourceId, []);
    expect((await publications())[0]!.status).toBe('NOT_CURRENT');
  });

  it('un proveedor inexistente se rechaza', async () => {
    await expect(
      h.suspension.suspend('00000000-0000-4000-8000-000000000000'),
    ).rejects.toThrow(/does not exist/);
  });
});

describe('HU-024 Publicación inválida', () => {
  it.each([
    ['sin título', { title: undefined }, 'MISSING_TITLE'],
    [
      'con URL http',
      { url: 'http://tienda.example.test/p/1' },
      'URL_NOT_HTTPS',
    ],
  ])('se guarda INVALID con el motivo: %s', async (_name, change, reason) => {
    const summary = await h.sync(sourceId, [
      fileItem({ id: 'bad', ...change }),
    ]);
    expect(summary.counts).toMatchObject({ created: 1, invalid: 1 });
    const [publication] = await publications();
    expect(publication).toMatchObject({
      status: 'INVALID',
      invalidReason: reason,
    });
    expect(await versionsOf(publication!.id)).toHaveLength(1);
    // Invalid publications have no offer.
    expect(await h.prisma.offer.count()).toBe(0);
  });

  it('un archivo de proveedor sin URL se importa como publicación válida (06-12-2026)', async () => {
    const summary = await h.sync(sourceId, [
      fileItem({ id: 'sin-url', url: undefined }),
    ]);
    expect(summary.counts).toMatchObject({ created: 1, invalid: 0 });
    const [publication] = await publications();
    expect(publication).toMatchObject({
      status: 'ACTIVE',
      invalidReason: null,
      url: null,
    });
  });

  it('sin identificador externo se guarda INVALID y reimportar no la duplica', async () => {
    const item = fileItem({ id: undefined, title: 'Sin id x 10' });
    await h.sync(sourceId, [item]);
    await h.sync(sourceId, [item]);
    const rows = await publications();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: 'INVALID',
      invalidReason: 'MISSING_EXTERNAL_ID',
    });
    expect(rows[0]!.externalId).toMatch(/^invalid-missing-id:/);
  });

  it('acumula los motivos y una publicación corregida pasa a ACTIVE', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', title: undefined, url: 'http://x.test' }),
    ]);
    expect((await publications())[0]!.invalidReason).toBe(
      'MISSING_TITLE,URL_NOT_HTTPS',
    );
    await h.sync(sourceId, [fileItem({ id: 'a' })]);
    expect((await publications())[0]).toMatchObject({
      status: 'ACTIVE',
      invalidReason: null,
    });
  });

  it('una publicación inválida ausente de una sincronización completa sigue INVALID', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', url: 'http://x.test' })]);
    await h.sync(sourceId, []);
    expect((await publications())[0]!.status).toBe('INVALID');
  });

  it('un elemento que no es un objeto se guarda INVALID', async () => {
    const stream = new InMemoryFeed([
      {
        ...fileItem({ id: 'x' }),
        externalId: null,
        title: null,
        url: null,
        raw: 'basura',
      },
    ]);
    await h.ingestion.runSync(sourceId, stream);
    expect((await publications())[0]!.status).toBe('INVALID');
  });
});

describe('HU-024 Contenido original no ejecutable', () => {
  it('se muestra sanitizado y el original se conserva intacto como dato', async () => {
    const description =
      '<p>Seguro</p><script>alert("x")</script><img src=x onerror=alert(1)>';
    await h.sync(sourceId, [fileItem({ id: 'a', description })]);
    const [publication] = await publications();
    const [version] = await versionsOf(publication!.id);
    const stored = (version!.raw as { description: string }).description;

    expect(stored).toBe(description);
    const shown = sanitizeDescription(stored);
    expect(shown).toBe('<p>Seguro</p>');
    expect(shown).not.toMatch(/script|onerror|alert/i);
  });
});

describe('HU-024 Procedencia trazable', () => {
  it('cada versión enlaza a la sincronización y a la fuente de la que vino', async () => {
    const first = await h.sync(sourceId, [
      fileItem({ id: 'a', title: 'T1 x 10' }),
    ]);
    h.clock.advanceMinutes(5);
    const second = await h.sync(sourceId, [
      fileItem({ id: 'a', title: 'T2 x 10' }),
    ]);

    const [publication] = await publications();
    const versions = await h.prisma.publicationVersion.findMany({
      where: { publicationId: publication!.id },
      orderBy: { createdAt: 'asc' },
      include: { syncRun: { include: { source: true } } },
    });
    expect(versions.map((v) => v.syncRunId)).toEqual([
      first.runId,
      second.runId,
    ]);
    for (const version of versions) {
      expect(version.syncRun.sourceId).toBe(sourceId);
      expect(version.syncRun.source.supplierId).toBe(supplierId);
      expect(version.syncRun.status).toBe('COMPLETED');
    }
    expect(publication!.lastSeenRunId).toBe(second.runId);
  });
});

describe('HU-024 Original inmutable: protección en la base de datos', () => {
  it('UPDATE sobre publication_versions es rechazado', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a' })]);
    await expect(
      h.prisma.$executeRawUnsafe(
        `UPDATE publication_versions SET raw = '{}'::jsonb`,
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      h.prisma.publicationVersion.updateMany({
        data: { contentHash: 'tampered' },
      }),
    ).rejects.toThrow(/append-only/);
  });

  it('DELETE sobre publication_versions es rechazado', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a' })]);
    await expect(
      h.prisma.$executeRawUnsafe('DELETE FROM publication_versions'),
    ).rejects.toThrow(/append-only/);
    await expect(h.prisma.publicationVersion.deleteMany()).rejects.toThrow(
      /append-only/,
    );
    expect(await h.prisma.publicationVersion.count()).toBe(1);
  });

  it('borrar una publicación con versiones es rechazado', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a' })]);
    await expect(h.prisma.publication.deleteMany()).rejects.toThrow();
    expect(await h.prisma.publication.count()).toBe(1);
  });

  it('INSERT de nuevas versiones sigue permitido', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', title: 'A x 1' })]);
    await h.sync(sourceId, [fileItem({ id: 'a', title: 'B x 1' })]);
    expect(await h.prisma.publicationVersion.count()).toBe(2);
  });
});

describe('HU-024 Concurrencia por fuente', () => {
  const traced = (
    events: string[],
    label: string,
    items: ReturnType<typeof fileItem>[],
  ) => {
    const inner = new InMemoryFeed(items, { batchSize: 1, delayMs: 80 });
    return {
      async open(source: Parameters<InMemoryFeed['open']>[0]) {
        events.push(`start-${label}`);
        const stream = await inner.open(source);
        return {
          get complete() {
            return stream.complete;
          },
          async *batches() {
            yield* stream.batches();
            events.push(`end-${label}`);
          },
        };
      },
    };
  };

  it('dos sincronizaciones de la misma fuente se serializan y no corrompen el estado', async () => {
    const items = [
      fileItem({ id: 'a' }),
      fileItem({ id: 'b' }),
      fileItem({ id: 'c' }),
    ];
    const events: string[] = [];
    const [one, two] = await Promise.all([
      h.ingestion.runSync(sourceId, traced(events, '1', items)),
      h.ingestion.runSync(sourceId, traced(events, '2', items)),
    ]);

    expect([one.status, two.status]).toEqual(['COMPLETED', 'COMPLETED']);
    // Never interleaved: one run starts and ends before the other one starts.
    expect(events).toHaveLength(4);
    expect(events[0]!.startsWith('start-')).toBe(true);
    expect(events[1]).toBe(`end-${events[0]!.slice(6)}`);
    expect(events[2]!.startsWith('start-')).toBe(true);
    expect(events[3]).toBe(`end-${events[2]!.slice(6)}`);
    expect(await h.prisma.syncRun.count({ where: { sourceId } })).toBe(2);
    // No duplicates and exactly one version per publication.
    expect(await h.prisma.publication.count()).toBe(3);
    expect(await h.prisma.publicationVersion.count()).toBe(3);
    expect(await h.prisma.offer.count()).toBe(3);
    expect(await h.prisma.syncRun.count({ where: { status: 'RUNNING' } })).toBe(
      0,
    );
  });

  it('con el reloj real, la segunda corrida empieza cuando termina la primera', async () => {
    const real = new IngestionService({
      store: h.store,
      audit: { record: async () => {} },
    });
    const items = [fileItem({ id: 'a' }), fileItem({ id: 'b' })];
    await Promise.all([
      real.runSync(
        sourceId,
        new InMemoryFeed(items, { batchSize: 1, delayMs: 100 }),
      ),
      real.runSync(
        sourceId,
        new InMemoryFeed(items, { batchSize: 1, delayMs: 100 }),
      ),
    ]);
    const runs = await h.prisma.syncRun.findMany({
      where: { sourceId },
      orderBy: { startedAt: 'asc' },
    });
    expect(runs[1]!.startedAt.getTime()).toBeGreaterThanOrEqual(
      runs[0]!.finishedAt!.getTime(),
    );
    expect(
      runs[0]!.finishedAt!.getTime() - runs[0]!.startedAt.getTime(),
    ).toBeGreaterThanOrEqual(150);
  });

  it('fuentes distintas no se bloquean entre sí', async () => {
    const other = await createSource(h.prisma, { supplierId });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = h.ingestion.runSync(
      sourceId,
      new InMemoryFeed([fileItem({ id: 'a' })], { gate }),
    );
    try {
      // Deterministic: the slow run is in progress (and held) before the
      // other source syncs; no wall-clock threshold is involved.
      for (let i = 0; i < 400; i += 1) {
        if (
          (await h.prisma.syncRun.count({
            where: { sourceId, status: 'RUNNING' },
          })) > 0
        ) {
          break;
        }
        await new Promise((resolve) => setImmediate(resolve));
      }
      expect(
        await h.prisma.syncRun.count({
          where: { sourceId, status: 'RUNNING' },
        }),
      ).toBe(1);
      // If the sources blocked each other this would wait for the held run.
      await h.sync(other.sourceId, [fileItem({ id: 'z' })]);
      expect(
        await h.prisma.syncRun.count({
          where: { sourceId: other.sourceId, status: 'COMPLETED' },
        }),
      ).toBe(1);
      expect(
        await h.prisma.syncRun.count({
          where: { sourceId, status: 'RUNNING' },
        }),
      ).toBe(1);
    } finally {
      release();
    }
    await slow;
  });
});

describe('HU-024 Auditoría', () => {
  it('registra inicio y fin de la sincronización y la suspensión, sin contenido original', async () => {
    const priv = await createSource(h.prisma, {
      supplierId,
      isPrivateIntegration: true,
    });
    const summary = await h.sync(priv.sourceId, [
      fileItem({
        id: 'a',
        title: 'TITULO-SECRETO x 10',
        description: 'DESCRIPCION-SECRETA',
      }),
    ]);
    await h.suspension.suspend(supplierId);

    const events = await h.prisma.auditEvent.findMany({
      orderBy: { createdAt: 'asc' },
    });
    expect(events.map((e) => e.action)).toEqual([
      'catalog.sync_run.started',
      'catalog.sync_run.finished',
      'catalog.supplier.suspended',
    ]);
    expect(events[0]).toMatchObject({
      targetType: 'sync_run',
      targetId: summary.runId,
      result: 'success',
    });
    expect(events[1]!.metadata).toMatchObject({
      status: 'COMPLETED',
      created: 1,
      itemsSeen: 1,
    });
    expect(events[2]).toMatchObject({
      targetType: 'supplier',
      targetId: supplierId,
    });
    expect(events[2]!.metadata).toMatchObject({ publicationsMarked: 1 });
    const dump = JSON.stringify(events);
    expect(dump).not.toMatch(/SECRET/);
    expect(dump).not.toContain('https://');
  });

  it('una corrida fallida se audita como failure', async () => {
    await h.ingestion.runSync(sourceId, {
      open: () => Promise.reject(new Error('boom')),
    });
    const finished = await h.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'catalog.sync_run.finished' },
    });
    expect(finished.result).toBe('failure');
    expect(finished.metadata).toMatchObject({
      status: 'FAILED',
      errorCode: 'Error',
    });
  });
});
