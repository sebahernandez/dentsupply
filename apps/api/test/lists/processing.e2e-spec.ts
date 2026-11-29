import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ListMaintenance,
  TransientIngestionError,
  type OcrEngine,
  type OcrPage,
  type PdfReader,
} from '@dentsupply/ingestion';
import { TesseractOcrEngine } from '@dentsupply/ingestion';
import { FakeOcr, ocrLine, page } from '@dentsupply/ingestion/testing';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import {
  fixture,
  listFromText,
  processor,
  runWorker,
  upload,
} from '../support/lists.js';

const requestOf = async (t: TestApp, listId: string) =>
  (await t.prisma.productList.findUniqueOrThrow({ where: { id: listId } }))
    .activeRequestId as string;

/** An OCR engine the test releases by hand. */
class GatedOcr implements OcrEngine {
  private release!: (page: OcrPage) => void;
  readonly started: Promise<void>;
  private markStarted!: () => void;
  constructor() {
    this.started = new Promise((resolve) => (this.markStarted = resolve));
  }
  recognize(): Promise<OcrPage> {
    this.markStarted();
    return new Promise((resolve) => (this.release = resolve));
  }
  finish(result: OcrPage) {
    this.release(result);
  }
  close() {
    return Promise.resolve();
  }
}

/** An OCR engine that never answers by itself but honors cancellation. */
const hangingOcr: OcrEngine = {
  recognize: (_image, options) =>
    new Promise((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () =>
        reject(options.signal?.reason),
      );
    }),
  close: () => Promise.resolve(),
};

describe('HU-017 Procesamiento', () => {
  let t: TestApp;
  let owner: Actor;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    t.storage.objects.clear();
    t.storage.failing = {};
    owner = await signedInUser(t);
  });

  const detail = async (id: string) =>
    (await owner.req('get', `/lists/${id}`).expect(200)).body;

  it('estados visibles: UPLOADED, PROCESSING (con progreso) y READY_FOR_REVIEW', async () => {
    const res = await upload(owner, t, {
      name: 'foto.png',
      bytes: fixture('lista-ocr.png'),
    }).expect(201);
    const id = res.body.list.id as string;
    expect((await detail(id)).list.status).toBe('UPLOADED');

    const gate = new GatedOcr();
    const running = processor(t, { ocr: gate }).process(await requestOf(t, id));
    await gate.started;
    const during = await detail(id);
    expect(during.list.status).toBe('PROCESSING');
    expect(during.list.progress).toEqual({ done: 0, total: 1, unit: 'pages' });
    expect(during.editable).toBe(false);

    gate.finish(page(ocrLine('Guantes - 3 cajas')));
    expect(await running).toMatchObject({ status: 'completed', itemCount: 1 });
    const after = await detail(id);
    expect(after.list.status).toBe('READY_FOR_REVIEW');
    expect(after.list.progress).toBeNull();
    expect(after.items).toHaveLength(1);
  });

  it('foto real con OCR local (Tesseract, sin servicios externos): líneas, cantidades y evidencia', async () => {
    const ocr = new TesseractOcrEngine();
    try {
      const res = await upload(owner, t, {
        name: 'foto.jpg',
        bytes: fixture('lista-ocr.jpg'),
      }).expect(201);
      const [outcome] = await runWorker(t, processor(t, { ocr }));
      expect(outcome).toMatchObject({ status: 'completed', itemCount: 4 });
      const body = await detail(res.body.list.id);
      expect(body.items[0]).toMatchObject({
        description: 'guantes de nitrilo talla M',
        quantity: '3',
      });
      expect(body.items[0].evidence.location).toMatchObject({
        type: 'OCR',
        page: 1,
      });
    } finally {
      await ocr.close();
    }
  });

  it('procesamiento exitoso: todos los ítems quedan listos para revisar', async () => {
    const id = await listFromText(
      owner,
      t,
      '3 x guantes\nresina A2 - 2\nalgodón',
    );
    const body = await detail(id);
    expect(body.list.status).toBe('READY_FOR_REVIEW');
    expect(body.items.map((i: { position: number }) => i.position)).toEqual([
      1, 2, 3,
    ]);
    t.mailer.clear();
    await runWorker(t);
    expect(t.mailer.outbox).toHaveLength(0); // sin avisos por correo
  });

  describe('Error transitorio', () => {
    it('se propaga para que la cola reintente, hasta 3 intentos en total', async () => {
      const res = await owner
        .req('post', '/lists/text', { text: 'guantes - 2' })
        .expect(201);
      const id = res.body.list.id as string;
      const requestId = await requestOf(t, id);
      t.storage.failing.get = true;
      const service = processor(t);
      await expect(
        service.process(requestId, { attempt: 1, maxAttempts: 3 }),
      ).rejects.toBeInstanceOf(TransientIngestionError);
      await expect(
        service.process(requestId, { attempt: 2, maxAttempts: 3 }),
      ).rejects.toBeInstanceOf(TransientIngestionError);
      expect((await detail(id)).list.status).toBe('PROCESSING');
      // El tercer intento agota los reintentos.
      expect(
        await service.process(requestId, { attempt: 3, maxAttempts: 3 }),
      ).toMatchObject({
        status: 'failed',
        code: 'STORAGE_UNAVAILABLE',
      });
      expect((await detail(id)).list.status).toBe('FAILED');
    });

    it('un reintento que funciona completa la lista', async () => {
      const res = await owner
        .req('post', '/lists/text', { text: 'guantes - 2' })
        .expect(201);
      const requestId = await requestOf(t, res.body.list.id);
      const service = processor(t);
      t.storage.failing.get = true;
      await expect(
        service.process(requestId, { attempt: 1, maxAttempts: 3 }),
      ).rejects.toThrow();
      t.storage.failing.get = false;
      expect(
        await service.process(requestId, { attempt: 2, maxAttempts: 3 }),
      ).toMatchObject({
        status: 'completed',
      });
    });
  });

  describe('Reintentos agotados o error permanente', () => {
    it('un archivo ilegible deja la lista FAILED con motivo comprensible, y el archivo se conserva', async () => {
      const res = await upload(owner, t, {
        name: 'roto.pdf',
        bytes: Buffer.from('%PDF-1.4\nesto no es un pdf valido'),
      }).expect(201);
      const id = res.body.list.id as string;
      const [outcome] = await runWorker(t);
      expect(outcome).toMatchObject({ status: 'failed', code: 'FILE_CORRUPT' });
      const body = await detail(id);
      expect(body.list.status).toBe('FAILED');
      expect(body.list.failure.message).toContain('dañado');
      expect(body.list.failure.reference).toMatch(/^LST-[A-Z0-9]{8}$/);
      // Sin detalles técnicos.
      expect(JSON.stringify(body.list.failure)).not.toMatch(
        /pdf\.js|Error|stack|InvalidPDF/i,
      );
      const row = await t.prisma.productList.findUniqueOrThrow({
        where: { id },
      });
      expect(t.storage.objects.has(row.storageKey)).toBe(true);
    });

    it('el titular puede volver a procesar una lista FAILED sin subir de nuevo el archivo', async () => {
      const res = await owner
        .req('post', '/lists/text', { text: 'guantes - 2' })
        .expect(201);
      const id = res.body.list.id as string;
      const requestId = await requestOf(t, id);
      t.storage.failing.get = true;
      await processor(t).process(requestId, { attempt: 3, maxAttempts: 3 });
      expect((await detail(id)).list.status).toBe('FAILED');
      t.storage.failing.get = false;
      await owner.req('post', `/lists/${id}/reprocess`, {}).expect(202);
      await runWorker(t);
      expect((await detail(id)).list.status).toBe('READY_FOR_REVIEW');
    });
  });

  describe('Idempotencia', () => {
    it('procesar dos veces la misma carga deja un solo conjunto de ítems', async () => {
      const res = await owner
        .req('post', '/lists/text', { text: 'a - 1\nb - 2\nc - 3' })
        .expect(201);
      const id = res.body.list.id as string;
      const requestId = await requestOf(t, id);
      const service = processor(t);
      expect(await service.process(requestId)).toMatchObject({
        status: 'completed',
      });
      expect(await service.process(requestId)).toEqual({ status: 'skipped' });
      expect(
        await t.prisma.productListItem.count({ where: { listId: id } }),
      ).toBe(3);
    });

    it('dos ejecuciones simultáneas del mismo trabajo no duplican ítems', async () => {
      const res = await owner
        .req('post', '/lists/text', { text: 'a - 1\nb - 2\nc - 3' })
        .expect(201);
      const id = res.body.list.id as string;
      const requestId = await requestOf(t, id);
      const outcomes = await Promise.all([
        processor(t).process(requestId),
        processor(t).process(requestId),
      ]);
      expect(
        outcomes.filter((o) => o.status === 'completed').length,
      ).toBeGreaterThanOrEqual(1);
      expect(
        await t.prisma.productListItem.count({ where: { listId: id } }),
      ).toBe(3);
      expect((await detail(id)).list.status).toBe('READY_FOR_REVIEW');
    });

    it('un trabajo viejo no pisa un reprocesamiento posterior', async () => {
      const res = await owner
        .req('post', '/lists/text', { text: 'a - 1' })
        .expect(201);
      const id = res.body.list.id as string;
      const first = await requestOf(t, id);
      await processor(t).process(first);
      await owner
        .req('post', `/lists/${id}/reprocess`, { confirmReplace: true })
        .expect(202);
      // La entrega duplicada del primer trabajo llega ahora: no es el vigente.
      expect(await processor(t).process(first)).toEqual({ status: 'skipped' });
      expect((await detail(id)).list.status).toBe('UPLOADED');
    });
  });

  describe('Un procesamiento a la vez', () => {
    it('rechaza volver a procesar una lista en cola o en PROCESSING', async () => {
      const res = await upload(owner, t, {
        name: 'foto.png',
        bytes: fixture('lista-ocr.png'),
      }).expect(201);
      const id = res.body.list.id as string;
      const queued = await owner.req('post', `/lists/${id}/reprocess`, {});
      expect(queued.status).toBe(409);
      expect(queued.body.code).toBe('PROCESSING_IN_PROGRESS');

      const gate = new GatedOcr();
      const running = processor(t, { ocr: gate }).process(
        await requestOf(t, id),
      );
      await gate.started;
      const during = await owner.req('post', `/lists/${id}/reprocess`, {
        confirmReplace: true,
      });
      expect(during.status).toBe(409);
      expect(during.body.code).toBe('PROCESSING_IN_PROGRESS');
      gate.finish(page(ocrLine('x - 1')));
      await running;
    });
  });

  describe('Tiempo máximo', () => {
    it('un procesamiento que supera el plazo se detiene y la lista queda FAILED, recuperable', async () => {
      const res = await upload(owner, t, {
        name: 'foto.png',
        bytes: fixture('lista-ocr.png'),
      }).expect(201);
      const id = res.body.list.id as string;
      const outcome = await processor(t, {
        ocr: hangingOcr,
        timeoutMs: 200,
      }).process(await requestOf(t, id));
      expect(outcome).toMatchObject({
        status: 'failed',
        code: 'PROCESSING_TIMEOUT',
      });
      expect((await detail(id)).list.status).toBe('FAILED');
      await owner.req('post', `/lists/${id}/reprocess`, {}).expect(202);
    });

    it('el barrido marca FAILED lo que lleva más de 10 minutos en PROCESSING (worker caído)', async () => {
      const res = await owner
        .req('post', '/lists/text', { text: 'a - 1' })
        .expect(201);
      const id = res.body.list.id as string;
      // Simula un worker que murió: la lista queda PROCESSING con su ficha.
      await t.prisma.productList.update({
        where: { id },
        data: {
          status: 'PROCESSING',
          processingToken: crypto.randomUUID(),
          processingStartedAt: new Date(Date.now() - 11 * 60_000),
        },
      });
      const maintenance = new ListMaintenance({
        prisma: t.prisma,
        storage: t.storage,
      });
      expect((await maintenance.sweep(new Date())).timedOut).toBe(1);
      const body = await detail(id);
      expect(body.list.status).toBe('FAILED');
      expect(body.list.failure.code).toBe('PROCESSING_TIMEOUT');
      // No toca lo que va dentro del plazo.
      await t.prisma.productList.update({
        where: { id },
        data: { status: 'PROCESSING', processingStartedAt: new Date() },
      });
      expect((await maintenance.sweep(new Date())).timedOut).toBe(0);
    });
  });

  describe('Eliminada durante el procesamiento', () => {
    it('se cancela y no queda ningún ítem ni archivo', async () => {
      const res = await upload(owner, t, {
        name: 'foto.png',
        bytes: fixture('lista-ocr.png'),
      }).expect(201);
      const id = res.body.list.id as string;
      const gate = new GatedOcr();
      const running = processor(t, { ocr: gate }).process(
        await requestOf(t, id),
      );
      await gate.started;
      await owner.req('delete', `/lists/${id}`).expect(204);
      gate.finish(page(ocrLine('Guantes - 3 cajas')));
      expect(await running).toEqual({ status: 'cancelled' });
      expect(await t.prisma.productList.count()).toBe(0);
      expect(await t.prisma.productListItem.count()).toBe(0);
      expect(t.storage.objects.size).toBe(0);
    });
  });
});

describe('HU-023 Errores', () => {
  let t: TestApp;
  let owner: Actor;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    t.storage.objects.clear();
    t.storage.failing = {};
    owner = await signedInUser(t);
  });

  const detail = async (id: string) =>
    (await owner.req('get', `/lists/${id}`).expect(200)).body;

  const brokenPdf = async () => {
    const res = await upload(owner, t, {
      name: 'escaneo.pdf',
      bytes: Buffer.from('%PDF-1.4\nbasura'),
    }).expect(201);
    return res.body.list.id as string;
  };

  it('falla total: FAILED con motivo comprensible y código de referencia, y el archivo se conserva', async () => {
    const id = await brokenPdf();
    await runWorker(t);
    const body = await detail(id);
    expect(body.list.status).toBe('FAILED');
    expect(body.list.failure.reference).toMatch(/^LST-/);
    expect(body.list.failure.message).toBeTruthy();
    const link = await owner.req('get', `/lists/${id}/file`).expect(200);
    expect(link.body.url).toContain('https://');
  });

  it('continuar a mano: la lista pasa a borrador sin ítems, con el original disponible', async () => {
    const id = await brokenPdf();
    await runWorker(t);
    const res = await owner.req('post', `/lists/${id}/manual`).expect(200);
    expect(res.body.list.status).toBe('READY_FOR_REVIEW');
    expect(res.body.list.failure).toBeNull();
    expect(res.body.items).toEqual([]);
    expect(res.body.editable).toBe(true);
    await owner.req('get', `/lists/${id}/file`).expect(200);
    const added = await owner
      .req('post', `/lists/${id}/items`, {
        description: 'Guantes M',
        quantity: 2,
      })
      .expect(201);
    expect(added.body.item.source).toBe('MANUAL');
    expect(added.body.item.evidence).toBeNull();
    // Solo una lista FAILED puede continuar a mano.
    await owner.req('post', `/lists/${id}/manual`).expect(409);
  });

  it('archivo dañado: se informa que está dañado y se ofrece otra carga o carga manual', async () => {
    const id = await brokenPdf();
    await runWorker(t);
    const body = await detail(id);
    expect(body.list.failure.code).toBe('FILE_CORRUPT');
    expect(body.list.failure.message).toMatch(
      /dañado.*subir otro archivo o cargar los ítems a mano/,
    );
  });

  it('falla parcial: conserva lo legible y deja un aviso por cada parte ilegible', async () => {
    const reader: PdfReader = {
      open: () =>
        Promise.resolve({
          pageCount: 3,
          readTextLines: (n: number) =>
            n === 3
              ? Promise.reject(new Error('boom'))
              : Promise.resolve([`Guantes página ${n} - ${n}`]),
          renderPng: () => Promise.reject(new Error('boom')),
          close: () => Promise.resolve(),
        }),
    };
    const res = await upload(owner, t, {
      name: 'tres.pdf',
      bytes: Buffer.from('%PDF-1.4\nbasura'),
    }).expect(201);
    const id = res.body.list.id as string;
    const [outcome] = await runWorker(
      t,
      processor(t, { extractor: { ocr: new FakeOcr(), pdf: reader } }),
    );
    expect(outcome).toMatchObject({
      status: 'completed',
      itemCount: 2,
      warningCount: 1,
    });
    const body = await detail(id);
    expect(body.list.status).toBe('READY_FOR_REVIEW');
    expect(body.items).toHaveLength(2);
    expect(body.warnings).toEqual([
      expect.objectContaining({
        code: 'UNREADABLE_PAGE',
        page: 3,
        message: 'No se pudo leer la página 3',
        resolved: false,
      }),
    ]);
  });

  describe('Reprocesar sin perder trabajo', () => {
    const draftWithEdits = async () => {
      const id = await listFromText(owner, t, 'guantes nitrilo\nresina A2 - 2');
      const body = await detail(id);
      await owner
        .req('patch', `/lists/${id}/items/${body.items[0].id}`, {
          version: 1,
          quantity: 5,
          description: 'Guantes nitrilo corregidos',
        })
        .expect(200);
      await owner
        .req('post', `/lists/${id}/items`, {
          description: 'Agregado a mano',
          quantity: 1,
        })
        .expect(201);
      return id;
    };

    it('advierte que la nueva extracción reemplazará los ítems y no reprocesa sin confirmación', async () => {
      const id = await draftWithEdits();
      const res = await owner.req('post', `/lists/${id}/reprocess`, {});
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({
        code: 'REPROCESS_CONFIRMATION_REQUIRED',
        extractedItems: 2,
        editedItems: 1,
        manualItems: 1,
      });
      const body = await detail(id);
      expect(body.list.status).toBe('READY_FOR_REVIEW');
      expect(body.items[0].description).toBe('Guantes nitrilo corregidos');
    });

    it('con confirmación reemplaza lo extraído y conserva lo agregado a mano', async () => {
      const id = await draftWithEdits();
      await owner
        .req('post', `/lists/${id}/reprocess`, { confirmReplace: true })
        .expect(202);
      await runWorker(t);
      const body = await detail(id);
      const descriptions = body.items.map(
        (i: { description: string }) => i.description,
      );
      expect(descriptions).toEqual([
        'guantes nitrilo',
        'resina A2',
        'Agregado a mano',
      ]);
      expect(body.items[0].version).toBe(1);
      expect(body.items[2].source).toBe('MANUAL');
    });
  });

  it('el trabajo nunca se pierde por una falla interna: un reintento fallido no modifica las ediciones guardadas', async () => {
    const id = await listFromText(owner, t, 'guantes nitrilo');
    const before = await detail(id);
    await owner
      .req('patch', `/lists/${id}/items/${before.items[0].id}`, {
        version: 1,
        quantity: 7,
      })
      .expect(200);
    const saved = await detail(id);
    await owner
      .req('post', `/lists/${id}/reprocess`, { confirmReplace: true })
      .expect(202);
    t.storage.failing.get = true;
    const requestId = (
      await t.prisma.productList.findUniqueOrThrow({ where: { id } })
    ).activeRequestId as string;
    await processor(t).process(requestId, { attempt: 3, maxAttempts: 3 });
    t.storage.failing.get = false;
    const after = await detail(id);
    expect(after.list.status).toBe('FAILED');
    expect(after.items).toEqual(saved.items);
    // Y puede seguir a mano con lo que ya tenía.
    const manual = await owner.req('post', `/lists/${id}/manual`).expect(200);
    expect(manual.body.items[0].quantity).toBe('7');
  });
});
