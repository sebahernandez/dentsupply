import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { COMPARISON_HOOKS } from '../../src/comparison/comparison.config.js';
import { ComparisonRunsService } from '../../src/comparison/application/comparison-runs.service.js';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import {
  addMember,
  createClinic,
  signedInUser,
  type Actor,
} from '../support/clinics.js';
import { DAY_MS } from '../support/clock.js';
import {
  compare,
  seedOffer,
  seedVersion,
  supplier,
} from '../support/comparison.js';

describe('HU-043 Comparar lista y HU-050 Historial', () => {
  let t: TestApp;

  /** Resolves once some backend waits for an advisory lock (bounded poll). */
  async function waitForBlockedAdvisoryLock(): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const rows = await t.prisma.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM pg_locks
        WHERE locktype = 'advisory' AND NOT granted`;
      if (Number(rows[0]?.n ?? 0) > 0) return;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error('the second request never blocked on the run lock');
  }
  let owner: Actor;
  let admin: Actor;
  const A = supplier('Alfa');
  const B = supplier('Beta');

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    owner = await signedInUser(t, { name: 'Dra. Dueña' });
    admin = await signedInUser(t, { name: 'Dr. Admin' });
    const clinicId = await createClinic(admin);
    await addMember(t, admin, clinicId, owner, 'MEMBER');
  });

  const twoOffers = () => [
    seedOffer(A, { price: '10000' }),
    seedOffer(B, { price: '9500' }),
  ];

  describe('HU-043', () => {
    it('crea una ejecución con versión, titular y fecha, y ambas estrategias, en la misma solicitud', async () => {
      const v = await seedVersion(t, owner, [{ offers: twoOffers() }]);
      const res = await compare(owner, v).expect(201);
      const run = res.body.run;
      expect(run).toMatchObject({
        listId: v.listId,
        versionNumber: 1,
        versionSearchStatus: 'DONE',
        currency: 'CLP',
      });
      expect(new Date(run.comparedAt).getTime()).toBeGreaterThan(0);
      expect(run.strategies.minCost.plan.knownTotal).toBe('19000');
      expect(run.strategies.minSuppliers.strategy).toBe('MIN_SUPPLIERS');
      const stored = await t.prisma.comparisonRun.findFirstOrThrow();
      expect(stored.ownerId).toBe(owner.userId);
      expect(stored.versionId).toBe(v.versionId);
    });

    it('usa las ofertas guardadas en la versión y no consulta el catálogo', async () => {
      // Ninguna publicación existe en el catálogo: solo lo guardado cuenta.
      const v = await seedVersion(t, owner, [{ offers: twoOffers() }]);
      expect(await t.prisma.publication.count()).toBe(0);
      const res = await compare(owner, v).expect(201);
      expect(res.body.run.items[0].offers).toHaveLength(2);
    });

    it.each(['PENDING', 'RUNNING'] as const)(
      'rechaza con conflicto si la búsqueda está %s y no crea ejecución',
      async (status) => {
        const v = await seedVersion(t, owner, [{ offers: twoOffers() }], {
          versionSearchStatus: status,
        });
        const res = await compare(owner, v).expect(409);
        expect(res.body.code).toBe('SEARCH_IN_PROGRESS');
        expect(await t.prisma.comparisonRun.count()).toBe(0);
      },
    );

    it.each(['PARTIAL', 'FAILED'] as const)(
      'con búsqueda %s crea la ejecución: ítems sin búsqueda, nunca «sin ofertas», y lo advierte',
      async (status) => {
        const v = await seedVersion(
          t,
          owner,
          [
            { offers: twoOffers() },
            { searchStatus: 'FAILED' },
            { searchStatus: 'PENDING' },
          ],
          { versionSearchStatus: status },
        );
        const res = await compare(owner, v).expect(201);
        const run = res.body.run;
        expect(run.versionSearchStatus).toBe(status);
        const reasons = run.strategies.minCost.plan.lines.map(
          (l: { unassignedReason: string | null }) => l.unassignedReason,
        );
        expect(reasons).toEqual([null, 'NOT_SEARCHED', 'NOT_SEARCHED']);
        expect(reasons).not.toContain('NO_RESULTS');
        expect(run.warnings).toContainEqual({
          code: 'ITEMS_WITHOUT_SEARCH',
          items: 2,
          versionSearchStatus: status,
        });
      },
    );

    it('un ítem buscado sin resultados es «sin resultados», distinto de «sin búsqueda»', async () => {
      const v = await seedVersion(t, owner, [{ offers: [] }]);
      const res = await compare(owner, v).expect(201);
      expect(
        res.body.run.strategies.minCost.plan.lines[0].unassignedReason,
      ).toBe('NO_RESULTS');
    });

    it('precios de más de 72 horas participan marcados y cada total que los incluye advierte', async () => {
      const old = new Date(Date.now() - 4 * DAY_MS).toISOString();
      const v = await seedVersion(t, owner, [
        { offers: [seedOffer(A, { verifiedAt: old })] },
      ]);
      const run = (await compare(owner, v).expect(201)).body.run;
      expect(run.items[0].offers[0].stale).toBe(true);
      for (const key of ['minCost', 'minSuppliers']) {
        expect(run.strategies[key].plan.warnings).toContainEqual({
          code: 'STALE_PRICES',
          lines: 1,
        });
      }
    });

    it('el reloj de la ejecución marca como desactualizado lo que ya pasó las 72 horas', async () => {
      const v = await seedVersion(t, owner, [{ offers: [seedOffer(A)] }]);
      t.clock.advance(4 * DAY_MS);
      try {
        const run = (await compare(owner, v).expect(201)).body.run;
        expect(run.items[0].offers[0].stale).toBe(true);
      } finally {
        t.clock.reset();
      }
    });

    it('un borrador no se compara: se rechaza', async () => {
      const v = await seedVersion(t, owner, [{ offers: twoOffers() }]);
      // La lista tiene además un borrador abierto de una versión nueva.
      await t.prisma.productList.update({
        where: { id: v.listId },
        data: { status: 'READY_FOR_REVIEW' },
      });
      const res = await owner
        .req('post', `/lists/${v.listId}/versions/draft/comparisons`)
        .expect(409);
      expect(res.body.code).toBe('DRAFT_NOT_COMPARABLE');
      // Una lista que solo tiene borrador no tiene versión 1 que comparar.
      const draftOnly = await t.prisma.productList.create({
        data: {
          ownerId: owner.userId,
          name: 'Solo borrador',
          status: 'READY_FOR_REVIEW',
          format: 'TEXT',
          sizeBytes: 1,
          storageKey: `lists/${owner.userId}/solo-borrador`,
        },
      });
      await owner
        .req('post', `/lists/${draftOnly.id}/versions/1/comparisons`)
        .expect(404);
      await owner
        .req('post', `/lists/${draftOnly.id}/versions/draft/comparisons`)
        .expect(409);
      expect(await t.prisma.comparisonRun.count()).toBe(0);
    });

    it('cada comparación es una ejecución nueva y la anterior se conserva sin cambios', async () => {
      const v = await seedVersion(t, owner, [{ offers: twoOffers() }]);
      const first = (await compare(owner, v).expect(201)).body.run;
      t.clock.advance(1000);
      const second = (await compare(owner, v).expect(201)).body.run;
      t.clock.reset();
      expect(second.id).not.toBe(first.id);
      const again = await owner
        .req('get', `/lists/${v.listId}/comparisons/${first.id}`)
        .expect(200);
      expect(again.body.run).toEqual(first);
      expect(await t.prisma.comparisonRun.count()).toBe(2);
    });

    it('una solicitud repetida mientras otra está en curso devuelve la misma ejecución', async () => {
      const v = await seedVersion(t, owner, [{ offers: twoOffers() }]);
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let entered!: () => void;
      const started = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const service = t.app.get(ComparisonRunsService) as unknown as {
        hooks: { afterLock?: () => Promise<void> } | null;
      };
      service.hooks = {
        afterLock: async () => {
          entered();
          await held;
        },
      };
      try {
        const first = compare(owner, v).then((r) => r);
        await started;
        // La primera ya tomó el candado y está calculando.
        const second = compare(owner, v).then((r) => r);
        // Deterministic: wait until the database reports a backend blocked on
        // the run lock (an ungranted advisory lock), instead of sleeping.
        await waitForBlockedAdvisoryLock();
        service.hooks = null;
        release();
        const [a, b] = await Promise.all([first, second]);
        expect(a.status).toBe(201);
        expect(b.status).toBe(201);
        expect(b.body.run.id).toBe(a.body.run.id);
        expect(await t.prisma.comparisonRun.count()).toBe(1);
      } finally {
        service.hooks = null;
        release();
      }
    });

    it('solicitudes simultáneas nunca dejan estado inconsistente', async () => {
      const v = await seedVersion(t, owner, [{ offers: twoOffers() }]);
      const results = await Promise.all(
        Array.from({ length: 4 }, () => compare(owner, v)),
      );
      expect(results.every((r) => r.status === 201)).toBe(true);
      const ids = new Set(results.map((r) => r.body.run.id as string));
      expect(await t.prisma.comparisonRun.count()).toBe(ids.size);
    });

    it('una versión guardada antes de que la oferta incluyera el proveedor pide actualizar la búsqueda, sin agrupar por nombre', async () => {
      const legacy = seedOffer(A) as Record<string, unknown>;
      delete legacy.supplierId;
      const v = await seedVersion(t, owner, [
        { offers: [legacy as ReturnType<typeof seedOffer>] },
      ]);
      const res = await compare(owner, v).expect(409);
      expect(res.body.code).toBe('SEARCH_RESULTS_OUTDATED');
      expect(await t.prisma.comparisonRun.count()).toBe(0);
    });

    it('es privada: otro usuario, incluido el ADMIN de la clínica, recibe el mismo 404 que ante una lista inexistente', async () => {
      const v = await seedVersion(t, owner, [{ offers: twoOffers() }]);
      const missing = await admin
        .req(
          'post',
          '/lists/6b0c2f6a-0000-4000-8000-000000000001/versions/1/comparisons',
        )
        .expect(404);
      const attack = await admin
        .req('post', `/lists/${v.listId}/versions/1/comparisons`)
        .expect(404);
      expect(attack.body).toEqual(missing.body);
      expect(await t.prisma.comparisonRun.count()).toBe(0);
      const run = (await compare(owner, v).expect(201)).body.run;
      for (const url of [
        `/lists/${v.listId}/comparisons`,
        `/lists/${v.listId}/comparisons/${run.id}`,
      ]) {
        expect((await admin.req('get', url).expect(404)).body).toEqual(
          missing.body,
        );
      }
    });
  });

  describe('HU-050', () => {
    it('copia fija: participantes completos, no participantes solo en conteo y motivo, aprobaciones y avisos', async () => {
      const v = await seedVersion(t, owner, [
        {
          offers: [
            seedOffer(A, { price: '10000' }),
            seedOffer(B, {
              level: 'POSSIBLE',
              price: '7000',
              title: 'Posible',
            }),
          ],
          alternatives: [seedOffer(B, { level: 'ALTERNATIVE' })],
        },
      ]);
      const run = (await compare(owner, v).expect(201)).body.run;
      const item = run.items[0];
      expect(item.offers).toHaveLength(1);
      expect(item.offers[0]).toMatchObject({
        supplierName: 'Alfa',
        price: '10000',
        currency: 'CLP',
        taxStatus: 'INCLUDED',
        level: 'EXACT',
        pack: { packType: 'caja' },
        stock: { state: 'UNKNOWN' },
        status: 'COMPUTED',
      });
      expect(item.offers[0].verifiedAt).toBeTruthy();
      expect(item.nonParticipating).toMatchObject({
        count: 2,
        reason: 'NOT_APPROVED',
        byLevel: { POSSIBLE: 1, ALTERNATIVE: 1, UNCLASSIFIED: 0 },
      });
      // No se copian completas: sin precio ni evidencia.
      for (const entry of item.nonParticipating.availableToApprove) {
        expect(Object.keys(entry).sort()).toEqual(
          ['level', 'publicationId', 'supplierName', 'title'].sort(),
        );
      }
      expect(run.approvalsUsed).toEqual([]);
    });

    it('no cambia al actualizar la búsqueda, revocar una aprobación, corregir el catálogo o cambiar un precio', async () => {
      const possible = seedOffer(B, { level: 'POSSIBLE', price: '7000' });
      const v = await seedVersion(t, owner, [
        { offers: [seedOffer(A, { price: '10000' }), possible] },
      ]);
      await owner
        .req(
          'put',
          `/lists/${v.listId}/versions/1/items/${v.itemIds[0]}/approvals/${possible.publicationId}`,
          {},
        )
        .expect(200);
      const first = (await compare(owner, v).expect(201)).body.run;
      expect(first.approvalsUsed).toHaveLength(1);
      expect(first.strategies.minCost.plan.knownTotal).toBe('14000');

      // La búsqueda de la versión se actualiza con otros precios y la oferta
      // aprobada desaparece; se revoca además la aprobación.
      await t.prisma.productListVersionItem.update({
        where: { id: v.itemIds[0] as string },
        data: {
          search: {
            outcome: 'NO_RESULTS',
            total: 0,
            query: null,
            view: null,
            searchedAt: new Date().toISOString(),
          },
        },
      });
      await owner
        .req(
          'delete',
          `/lists/${v.listId}/versions/1/items/${v.itemIds[0]}/approvals/${possible.publicationId}`,
        )
        .expect(204);
      const again = await owner
        .req('get', `/lists/${v.listId}/comparisons/${first.id}`)
        .expect(200);
      expect(again.body.run).toEqual(first);
    });

    it('la base de datos rechaza cualquier UPDATE de una ejecución', async () => {
      const v = await seedVersion(t, owner, [{ offers: twoOffers() }]);
      const run = (await compare(owner, v).expect(201)).body.run;
      await expect(
        t.prisma
          .$executeRaw`UPDATE comparison_runs SET "versionNumber" = 99 WHERE id = ${run.id}::uuid`,
      ).rejects.toThrow(/immutable/);
      await expect(
        t.prisma
          .$executeRaw`UPDATE comparison_runs SET items = '[]'::jsonb WHERE id = ${run.id}::uuid`,
      ).rejects.toThrow(/immutable/);
    });

    it('lista el historial de la más nueva a la más antigua con lo que pide el historial', async () => {
      const v1 = await seedVersion(t, owner, [{ offers: twoOffers() }]);
      const v2 = await seedVersion(
        t,
        owner,
        [{ offers: twoOffers() }, { offers: twoOffers() }],
        { listId: v1.listId, number: 2 },
      );
      const r1 = (await compare(owner, v1).expect(201)).body.run;
      t.clock.advance(1000);
      const r2 = (await compare(owner, v2).expect(201)).body.run;
      t.clock.advance(1000);
      const r3 = (await compare(owner, v2).expect(201)).body.run;
      t.clock.reset();
      await owner
        .req('post', `/lists/${v1.listId}/comparisons/${r3.id}/selection`, {
          strategy: 'MIN_COST',
        })
        .expect(201);
      await owner
        .req('post', `/lists/${v1.listId}/comparisons/${r3.id}/drafts`, {})
        .expect(201);

      const res = await owner
        .req('get', `/lists/${v1.listId}/comparisons`)
        .expect(200);
      const rows = res.body.comparisons;
      expect(rows.map((r: { id: string }) => r.id)).toEqual([
        r3.id,
        r2.id,
        r1.id,
      ]);
      expect(rows[0]).toMatchObject({
        versionNumber: 2,
        hasSelection: true,
        draftCount: 1,
        summary: {
          minCost: {
            covered: 2,
            total: 2,
            supplierCount: 1,
            knownTotal: '38000',
          },
          minSuppliers: { covered: 2, total: 2 },
        },
      });
      expect(rows[0].comparedAt).toBeTruthy();
      expect(rows[2]).toMatchObject({
        versionNumber: 1,
        hasSelection: false,
        draftCount: 0,
      });
    });

    it('volver a comparar crea una ejecución nueva sin selección y la anterior conserva la suya', async () => {
      const v = await seedVersion(t, owner, [{ offers: twoOffers() }]);
      const first = (await compare(owner, v).expect(201)).body.run;
      await owner
        .req('post', `/lists/${v.listId}/comparisons/${first.id}/selection`, {
          strategy: 'MIN_COST',
        })
        .expect(201);
      await owner
        .req('post', `/lists/${v.listId}/comparisons/${first.id}/drafts`, {})
        .expect(201);
      t.clock.advance(1000);
      const second = (await compare(owner, v).expect(201)).body.run;
      t.clock.reset();
      await owner
        .req('get', `/lists/${v.listId}/comparisons/${second.id}/selection`)
        .expect(404);
      expect(
        (
          await owner
            .req('get', `/lists/${v.listId}/comparisons/${first.id}/drafts`)
            .expect(200)
        ).body.drafts,
      ).toHaveLength(1);
    });

    it('borrar una ejecución elimina su selección y sus borradores y no toca a las demás', async () => {
      const v = await seedVersion(t, owner, [{ offers: twoOffers() }]);
      const first = (await compare(owner, v).expect(201)).body.run;
      t.clock.advance(1000);
      const second = (await compare(owner, v).expect(201)).body.run;
      t.clock.reset();
      for (const run of [first, second]) {
        await owner
          .req('post', `/lists/${v.listId}/comparisons/${run.id}/selection`, {
            strategy: 'MIN_COST',
          })
          .expect(201);
        await owner
          .req('post', `/lists/${v.listId}/comparisons/${run.id}/drafts`, {})
          .expect(201);
      }
      await owner
        .req('delete', `/lists/${v.listId}/comparisons/${first.id}`)
        .expect(204);
      expect(await t.prisma.comparisonRun.count()).toBe(1);
      expect(await t.prisma.comparisonSelection.count()).toBe(1);
      expect(await t.prisma.rfqDraft.count()).toBe(1);
      const kept = await owner
        .req('get', `/lists/${v.listId}/comparisons/${second.id}`)
        .expect(200);
      expect(kept.body.run).toEqual(second);
    });

    it('borrar la lista elimina todas sus ejecuciones con selecciones y borradores', async () => {
      const v = await seedVersion(t, owner, [{ offers: twoOffers() }]);
      const run = (await compare(owner, v).expect(201)).body.run;
      await owner
        .req('post', `/lists/${v.listId}/comparisons/${run.id}/selection`, {
          strategy: 'MIN_COST',
        })
        .expect(201);
      await owner
        .req('post', `/lists/${v.listId}/comparisons/${run.id}/drafts`, {})
        .expect(201);
      await owner.req('delete', `/lists/${v.listId}`).expect(204);
      expect(await t.prisma.comparisonRun.count()).toBe(0);
      expect(await t.prisma.comparisonSelection.count()).toBe(0);
      expect(await t.prisma.rfqDraft.count()).toBe(0);
    });

    it('no vence por el paso del tiempo', async () => {
      const v = await seedVersion(t, owner, [{ offers: twoOffers() }]);
      const run = (await compare(owner, v).expect(201)).body.run;
      t.clock.advance(400 * DAY_MS);
      try {
        await owner
          .req('get', `/lists/${v.listId}/comparisons/${run.id}`)
          .expect(200);
      } finally {
        t.clock.reset();
      }
    });

    it('otro usuario no lista, ve ni borra las ejecuciones: 404 idéntico y nada cambia', async () => {
      const v = await seedVersion(t, owner, [{ offers: twoOffers() }]);
      const run = (await compare(owner, v).expect(201)).body.run;
      const ghost = '6b0c2f6a-0000-4000-8000-000000000002';
      const missing = await admin
        .req('delete', `/lists/${ghost}/comparisons/${ghost}`)
        .expect(404);
      const attack = await admin
        .req('delete', `/lists/${v.listId}/comparisons/${run.id}`)
        .expect(404);
      expect(attack.body).toEqual(missing.body);
      expect(await t.prisma.comparisonRun.count()).toBe(1);
    });
  });
});

void COMPARISON_HOOKS;
