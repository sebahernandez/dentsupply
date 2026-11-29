import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ListMaintenance,
  TransientIngestionError,
  type OfferSearchEngine,
} from '@dentsupply/ingestion';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import {
  addMember,
  createClinic,
  signedInUser,
  type Actor,
} from '../support/clinics.js';
import {
  listFromText,
  realEngine,
  runSearches,
  searcher,
} from '../support/lists.js';
import { seedWorld } from '../search/support.js';

interface VersionItem {
  searchStatus: string;
  search: {
    outcome: string;
    view: { results: { offers: { level: string | null }[] }[] };
    query: { text: string; by: string };
  } | null;
}

/** Wraps the real engine; `fail(text)` decides which queries blow up. */
function flaky(
  t: TestApp,
  fail: (text: string, call: number) => boolean,
): OfferSearchEngine & { calls: string[] } {
  const real = realEngine(t);
  const calls: string[] = [];
  return {
    calls,
    run: (text, filters, page) => {
      calls.push(text);
      if (fail(text, calls.length)) return Promise.reject(new Error('db down'));
      return real.run(text, filters, page);
    },
  };
}

describe('HU-021 Búsqueda de ofertas en segundo plano', () => {
  let t: TestApp;
  let owner: Actor;
  let admin: Actor;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    t.storage.objects.clear();
    await seedWorld(t);
    owner = await signedInUser(t, { name: 'Dra. Dueña' });
    admin = await signedInUser(t, { name: 'Dr. Admin' });
    const clinicId = await createClinic(admin);
    await addMember(t, admin, clinicId, owner, 'MEMBER');
  });

  const version = async (id: string, n = 1, who: Actor = owner) =>
    (await who.req('get', `/lists/${id}/versions/${n}`).expect(200)).body
      .version as {
      searchStatus: string;
      searchProgress: { total: number; done: number; failed: number };
      searchedAt: string | null;
      items: VersionItem[];
    };

  const confirmed = async (text: string) => {
    const id = await listFromText(owner, t, text);
    const res = await owner.req('post', `/lists/${id}/confirm`).expect(201);
    return { id, res };
  };

  it('confirmar responde de inmediato: la versión queda congelada y la búsqueda PENDING, sin resultados inventados', async () => {
    const { id, res } = await confirmed(
      'Resina Ejemplo Flow A2 - 2\nProducto inexistente zzz - 1',
    );
    expect(res.body.version).toMatchObject({
      number: 1,
      itemCount: 2,
      searchStatus: 'PENDING',
      searchProgress: { total: 2, done: 0, failed: 0 },
      searchedAt: null,
    });
    for (const item of res.body.version.items as VersionItem[]) {
      expect(item.searchStatus).toBe('PENDING');
      expect(item.search).toBeNull(); // pendiente, nunca «sin resultados»
    }
    // La solicitud se registró en la misma transacción que la versión.
    const request = await t.prisma.versionSearchRequest.findFirstOrThrow();
    const row = await t.prisma.productListVersion.findFirstOrThrow({
      where: { listId: id },
    });
    expect(row.searchActiveRequestId).toBe(request.id);
  });

  it('un borrador nunca dispara búsquedas', async () => {
    const engine = flaky(t, () => false);
    await listFromText(owner, t, 'Resina Ejemplo Flow A2 - 2');
    expect(await runSearches(t, searcher(t, { engine }))).toEqual([]);
    expect(engine.calls).toEqual([]);
    expect(await t.prisma.versionSearchRequest.count()).toBe(0);
  });

  it('el trabajo busca cada ítem con la clasificación de HU-004 y la versión queda DONE', async () => {
    const { id } = await confirmed(
      'Resina Ejemplo Flow A2 - 2\nProducto inexistente zzz - 1',
    );
    const [outcome] = await runSearches(t);
    expect(outcome).toEqual({
      status: 'finished',
      version: 'DONE',
      done: 2,
      failed: 0,
    });
    const v = await version(id);
    expect(v.searchStatus).toBe('DONE');
    expect(v.searchedAt).not.toBeNull();
    const [found, missing] = v.items;
    expect(found?.searchStatus).toBe('DONE');
    expect(found?.search?.outcome).toBe('RESULTS');
    const levels = found?.search?.view.results.flatMap((r) =>
      r.offers.map((o) => o.level),
    );
    expect(levels).toContain('EXACT');
    // «Sin resultados» solo existe cuando la búsqueda realmente corrió.
    expect(missing?.searchStatus).toBe('DONE');
    expect(missing?.search?.outcome).toBe('NO_RESULTS');
  });

  it('un ítem con código se busca primero por su código', async () => {
    const id = await listFromText(owner, t, 'cualquier cosa - 1');
    const {
      body: { items },
    } = await owner.req('get', `/lists/${id}`).expect(200);
    await owner
      .req('patch', `/lists/${id}/items/${items[0].id}`, {
        version: 1,
        code: 'DA-FLOW-A2',
      })
      .expect(200);
    await owner.req('post', `/lists/${id}/confirm`).expect(201);
    await runSearches(t);
    expect((await version(id)).items[0]?.search).toMatchObject({
      outcome: 'RESULTS',
      query: { text: 'DA-FLOW-A2', by: 'CODE' },
    });
  });

  it('las búsquedas de la lista no entran al historial personal', async () => {
    await confirmed('Resina Ejemplo Flow A2 - 2');
    await runSearches(t);
    const history = await owner.req('get', '/search/history').expect(200);
    expect(history.body.entries).toEqual([]);
    expect(await t.prisma.searchHistoryEntry.count()).toBe(0);
  });

  describe('Idempotencia', () => {
    it('una entrega repetida del mismo trabajo no vuelve a buscar', async () => {
      await confirmed('Resina Ejemplo Flow A2 - 2');
      const request = await t.prisma.versionSearchRequest.findFirstOrThrow();
      const engine = flaky(t, () => false);
      const service = searcher(t, { engine });
      expect((await service.process(request.id)).status).toBe('finished');
      const calls = engine.calls.length;
      expect(await service.process(request.id)).toEqual({ status: 'skipped' });
      expect(engine.calls).toHaveLength(calls);
    });
  });

  describe('Error transitorio', () => {
    it('se reintenta y el segundo intento completa solo lo que faltaba', async () => {
      const { id } = await confirmed(
        'Resina Ejemplo Flow A2 - 2\nAnestesia Ejemplo - 1',
      );
      const request = await t.prisma.versionSearchRequest.findFirstOrThrow();
      let broken = true;
      const engine = flaky(t, (text) => broken && text.startsWith('Anestesia'));
      const service = searcher(t, { engine });
      await expect(
        service.process(request.id, { attempt: 1, maxAttempts: 3 }),
      ).rejects.toBeInstanceOf(TransientIngestionError);
      // Mientras reintenta: RUNNING, lo hecho se conserva, lo que falta sigue PENDING.
      let v = await version(id);
      expect(v.searchStatus).toBe('RUNNING');
      expect(v.items.map((i) => i.searchStatus)).toEqual(['DONE', 'PENDING']);
      expect(v.items[1]?.search).toBeNull();

      broken = false;
      engine.calls.length = 0;
      const outcome = await service.process(request.id, {
        attempt: 2,
        maxAttempts: 3,
      });
      expect(outcome).toMatchObject({ status: 'finished', version: 'DONE' });
      // Solo el ítem pendiente se buscó de nuevo.
      expect(engine.calls.every((text) => text.startsWith('Anestesia'))).toBe(
        true,
      );
      v = await version(id);
      expect(v.items.map((i) => i.searchStatus)).toEqual(['DONE', 'DONE']);
    });
  });

  describe('Fallo permanente', () => {
    it('agotados los intentos la versión queda FAILED: los ítems fallidos no se muestran como «sin resultados»', async () => {
      const { id } = await confirmed('Resina Ejemplo Flow A2 - 2');
      const request = await t.prisma.versionSearchRequest.findFirstOrThrow();
      const service = searcher(t, { engine: flaky(t, () => true) });
      const outcome = await service.process(request.id, {
        attempt: 3,
        maxAttempts: 3,
      });
      expect(outcome).toMatchObject({ version: 'FAILED', done: 0, failed: 1 });
      const v = await version(id);
      expect(v.searchStatus).toBe('FAILED');
      expect(v.searchProgress).toEqual({ total: 1, done: 0, failed: 1 });
      expect(v.items[0]).toMatchObject({
        searchStatus: 'FAILED',
        search: null,
      });
      // Sin detalle técnico, con referencia de soporte.
      const body = await owner
        .req('get', `/lists/${id}/versions/1`)
        .expect(200);
      expect(body.body.version.searchFailureReference).toMatch(/^LST-/);
      expect(JSON.stringify(body.body)).not.toContain('db down');
    });
  });

  describe('Falla parcial y actualización', () => {
    const partial = async () => {
      const { id } = await confirmed(
        'Resina Ejemplo Flow A2 - 2\nAnestesia Ejemplo - 1',
      );
      const request = await t.prisma.versionSearchRequest.findFirstOrThrow();
      await searcher(t, {
        engine: flaky(t, (text) => text.startsWith('Anestesia')),
      }).process(request.id, { attempt: 3, maxAttempts: 3 });
      return id;
    };

    it('conserva los ítems buscados y marca los fallidos; la versión queda PARTIAL', async () => {
      const id = await partial();
      const v = await version(id);
      expect(v.searchStatus).toBe('PARTIAL');
      expect(v.searchProgress).toEqual({ total: 2, done: 1, failed: 1 });
      expect(v.items.map((i) => i.searchStatus)).toEqual(['DONE', 'FAILED']);
      expect(v.items[0]?.search?.outcome).toBe('RESULTS');
      expect(v.items[1]?.search).toBeNull();
    });

    it('actualizar vuelve a buscar solo lo que faltaba, sin tocar los ítems ni los resultados ya obtenidos', async () => {
      const id = await partial();
      const before = await t.prisma.productListVersionItem.findMany({
        orderBy: { position: 'asc' },
      });
      const res = await owner
        .req('post', `/lists/${id}/versions/1/refresh-results`, {})
        .expect(202);
      expect(res.body.version.searchStatus).toBe('PENDING');
      expect(
        res.body.version.items.map((i: VersionItem) => i.searchStatus),
      ).toEqual(['DONE', 'PENDING']);

      const engine = flaky(t, () => false);
      await runSearches(t, searcher(t, { engine }));
      expect(engine.calls.every((text) => text.startsWith('Anestesia'))).toBe(
        true,
      );
      const v = await version(id);
      expect(v.searchStatus).toBe('DONE');
      expect(v.items.every((i) => i.searchStatus === 'DONE')).toBe(true);
      const after = await t.prisma.productListVersionItem.findMany({
        orderBy: { position: 'asc' },
      });
      // Los ítems (contenido) no cambian y el ya buscado conserva su resultado.
      expect(after.map((i) => [i.description, i.quantity, i.evidence])).toEqual(
        before.map((i) => [i.description, i.quantity, i.evidence]),
      );
      expect(after[0]?.search).toEqual(before[0]?.search);
    });

    it('con todo DONE, actualizar busca de nuevo todos los ítems sobre el catálogo actual', async () => {
      const { id } = await confirmed('Resina Ejemplo Flow A2 - 2');
      await runSearches(t);
      const first = await version(id);
      await new Promise((r) => setTimeout(r, 15));
      await owner
        .req('post', `/lists/${id}/versions/1/refresh-results`, {})
        .expect(202);
      const engine = flaky(t, () => false);
      await runSearches(t, searcher(t, { engine }));
      expect(engine.calls.length).toBeGreaterThan(0);
      const second = await version(id);
      expect(second.searchStatus).toBe('DONE');
      expect((second.searchedAt ?? '') > (first.searchedAt ?? '')).toBe(true);
    });

    it('no se puede actualizar mientras la búsqueda está en curso', async () => {
      const { id } = await confirmed('Resina Ejemplo Flow A2 - 2');
      const res = await owner.req(
        'post',
        `/lists/${id}/versions/1/refresh-results`,
        {},
      );
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SEARCH_IN_PROGRESS');
      expect(await t.prisma.versionSearchRequest.count()).toBe(1);
    });
  });

  describe('Tiempo máximo y lista eliminada', () => {
    it('el barrido cierra una búsqueda colgada: pendientes pasan a FAILED, nunca a «sin resultados»', async () => {
      const { id } = await confirmed('Resina Ejemplo Flow A2 - 2');
      await t.prisma.productListVersion.updateMany({
        where: { listId: id },
        data: {
          searchStatus: 'RUNNING',
          searchToken: crypto.randomUUID(),
          searchStartedAt: new Date(Date.now() - 11 * 60_000),
        },
      });
      const result = await new ListMaintenance({
        prisma: t.prisma,
        storage: t.storage,
      }).sweep(new Date());
      expect(result.searchTimedOut).toBe(1);
      const v = await version(id);
      expect(v.searchStatus).toBe('FAILED');
      expect(v.items[0]).toMatchObject({
        searchStatus: 'FAILED',
        search: null,
      });
    });

    it('si la lista se elimina durante la búsqueda no queda nada ni se escribe nada', async () => {
      const { id } = await confirmed(
        'Resina Ejemplo Flow A2 - 2\nAnestesia Ejemplo - 1',
      );
      const request = await t.prisma.versionSearchRequest.findFirstOrThrow();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const real = realEngine(t);
      const engine: OfferSearchEngine = {
        run: async (text, f, p) => {
          await gate;
          return real.run(text, f, p);
        },
      };
      const running = searcher(t, { engine }).process(request.id);
      await new Promise((r) => setTimeout(r, 50));
      await owner.req('delete', `/lists/${id}`).expect(204);
      release();
      expect((await running).status).toBe('superseded');
      expect(await t.prisma.productListVersionItem.count()).toBe(0);
    });
  });

  describe('Aislamiento', () => {
    it('otro usuario, incluido el ADMIN de la clínica, no ve el estado ni puede actualizar', async () => {
      const { id } = await confirmed('Resina Ejemplo Flow A2 - 2');
      await runSearches(t);
      for (const path of [`/lists/${id}/versions/1`, `/lists/${id}/versions`]) {
        expect((await admin.req('get', path)).status).toBe(404);
      }
      const before = await t.prisma.productListVersion.findFirstOrThrow({
        where: { listId: id },
      });
      const res = await admin.req(
        'post',
        `/lists/${id}/versions/1/refresh-results`,
        {},
      );
      expect(res.status).toBe(404);
      const after = await t.prisma.productListVersion.findFirstOrThrow({
        where: { listId: id },
      });
      expect(after).toEqual(before);
      expect(await t.prisma.versionSearchRequest.count()).toBe(1);
    });
  });
});
