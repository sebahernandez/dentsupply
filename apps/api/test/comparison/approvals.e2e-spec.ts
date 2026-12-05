import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import {
  addMember,
  createClinic,
  signedInUser,
  type Actor,
} from '../support/clinics.js';
import {
  compare,
  seedOffer,
  seedVersion,
  supplier,
} from '../support/comparison.js';

describe('HU-046 Alternativas', () => {
  let t: TestApp;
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

  const approvalUrl = (
    v: { listId: string },
    itemId: string,
    publicationId: string,
    number = 1,
  ) =>
    `/lists/${v.listId}/versions/${number}/items/${itemId}/approvals/${publicationId}`;

  const runOf = async (v: { listId: string; number: number }) =>
    (await compare(owner, v).expect(201)).body.run;

  it('una oferta no aprobada se muestra como disponible para aprobar pero no participa en ninguna estrategia', async () => {
    const possible = seedOffer(B, { level: 'POSSIBLE', price: '7000' });
    const v = await seedVersion(t, owner, [
      { offers: [seedOffer(A, { price: '10000' }), possible] },
    ]);
    const run = await runOf(v);
    const item = run.items[0];
    expect(
      item.offers.map((o: { publicationId: string }) => o.publicationId),
    ).not.toContain(possible.publicationId);
    expect(item.nonParticipating.availableToApprove).toEqual([
      {
        publicationId: possible.publicationId,
        level: 'POSSIBLE',
        title: possible.title,
        supplierName: 'Beta',
      },
    ]);
    for (const key of ['minCost', 'minSuppliers']) {
      expect(JSON.stringify(run.strategies[key].picks)).not.toContain(
        possible.publicationId,
      );
    }
  });

  it('aprobar una POSSIBLE la hace participar en las comparaciones siguientes, solo en ese ítem', async () => {
    const possible = seedOffer(B, { level: 'POSSIBLE', price: '7000' });
    const v = await seedVersion(t, owner, [
      { offers: [seedOffer(A, { price: '10000' }), possible] },
      { offers: [seedOffer(A, { price: '10000' }), possible] },
    ]);
    const res = await owner
      .req(
        'put',
        approvalUrl(v, v.itemIds[0] as string, possible.publicationId),
        {},
      )
      .expect(200);
    expect(res.body.approval).toMatchObject({
      itemId: v.itemIds[0],
      publicationId: possible.publicationId,
      level: 'POSSIBLE',
      available: true,
    });
    const run = await runOf(v);
    const [first, second] = run.items;
    expect(
      first.offers.map((o: { publicationId: string }) => o.publicationId),
    ).toContain(possible.publicationId);
    expect(
      first.offers.find(
        (o: { publicationId: string }) =>
          o.publicationId === possible.publicationId,
      ),
    ).toMatchObject({
      approved: true,
      level: 'POSSIBLE',
    });
    // La aprobación es por ítem: en el otro sigue sin aprobar.
    expect(
      second.offers.map((o: { publicationId: string }) => o.publicationId),
    ).not.toContain(possible.publicationId);
    expect(run.strategies.minCost.plan.lines[0].supplierName).toBe('Beta');
    expect(run.strategies.minCost.plan.lines[1].supplierName).toBe('Alfa');
    expect(run.approvalsUsed).toEqual([
      expect.objectContaining({
        itemId: v.itemIds[0],
        publicationId: possible.publicationId,
        level: 'POSSIBLE',
      }),
    ]);
  });

  it('una ALTERNATIVE exige una confirmación adicional explícita', async () => {
    const alternative = seedOffer(B, { level: 'ALTERNATIVE', price: '5000' });
    const v = await seedVersion(t, owner, [
      { offers: [seedOffer(A)], alternatives: [alternative] },
    ]);
    const url = approvalUrl(
      v,
      v.itemIds[0] as string,
      alternative.publicationId,
    );
    const refused = await owner.req('put', url, {}).expect(409);
    expect(refused.body.code).toBe('ALTERNATIVE_CONFIRMATION_REQUIRED');
    expect(await t.prisma.comparisonApproval.count()).toBe(0);
    const ok = await owner
      .req('put', url, { confirmNotEquivalent: true })
      .expect(200);
    expect(ok.body.approval.level).toBe('ALTERNATIVE');
    expect((await runOf(v)).items[0].offers).toHaveLength(2);
  });

  it('una oferta sin clasificar se trata como POSSIBLE: solo participa si se aprobó', async () => {
    const loose = seedOffer(B, { level: null, price: '4000' });
    const v = await seedVersion(t, owner, [
      { offers: [seedOffer(A, { price: '10000' }), loose] },
    ]);
    expect((await runOf(v)).items[0].nonParticipating.byLevel).toEqual({
      POSSIBLE: 0,
      ALTERNATIVE: 0,
      UNCLASSIFIED: 1,
    });
    const res = await owner
      .req(
        'put',
        approvalUrl(v, v.itemIds[0] as string, loose.publicationId),
        {},
      )
      .expect(200);
    expect(res.body.approval.level).toBe('UNCLASSIFIED');
    const run = await runOf(v);
    expect(run.strategies.minCost.plan.lines[0].supplierName).toBe('Beta');
  });

  it('una oferta EXACT no se aprueba (ya participa) ni una que no está en los resultados', async () => {
    const exact = seedOffer(A);
    const v = await seedVersion(t, owner, [{ offers: [exact] }]);
    const item = v.itemIds[0] as string;
    expect(
      (
        await owner
          .req('put', approvalUrl(v, item, exact.publicationId), {})
          .expect(409)
      ).body.code,
    ).toBe('OFFER_ALREADY_ELIGIBLE');
    expect(
      (
        await owner
          .req('put', approvalUrl(v, item, randomUUID()), {})
          .expect(409)
      ).body.code,
    ).toBe('OFFER_NOT_IN_RESULTS');
    expect(await t.prisma.comparisonApproval.count()).toBe(0);
  });

  it('aprobar dos veces es idempotente y no duplica el registro', async () => {
    const possible = seedOffer(B, { level: 'POSSIBLE' });
    const v = await seedVersion(t, owner, [
      { offers: [seedOffer(A), possible] },
    ]);
    const url = approvalUrl(v, v.itemIds[0] as string, possible.publicationId);
    await owner.req('put', url, {}).expect(200);
    await owner.req('put', url, {}).expect(200);
    expect(await t.prisma.comparisonApproval.count()).toBe(1);
    expect(
      await t.prisma.auditEvent.count({
        where: { action: 'comparison.approval.approved' },
      }),
    ).toBe(1);
  });

  it('persiste al actualizar la búsqueda si la oferta sigue; si ya no aparece queda «aprobada, ya no disponible» y no participa', async () => {
    const possible = seedOffer(B, { level: 'POSSIBLE', price: '7000' });
    const v = await seedVersion(t, owner, [
      { offers: [seedOffer(A, { price: '10000' }), possible] },
    ]);
    const item = v.itemIds[0] as string;
    await owner
      .req('put', approvalUrl(v, item, possible.publicationId), {})
      .expect(200);

    const refresh = async (offers: ReturnType<typeof seedOffer>[]) => {
      const row = await t.prisma.productListVersionItem.findUniqueOrThrow({
        where: { id: item },
      });
      const search = row.search as {
        view: { results: { offers: unknown[] }[] };
      };
      search.view.results[0]!.offers = offers;
      await t.prisma.productListVersionItem.update({
        where: { id: item },
        data: { search: search as never },
      });
    };

    // La búsqueda se actualiza y la oferta sigue entre los resultados.
    await refresh([
      seedOffer(A, { price: '9000' }),
      { ...possible, price: '6500' },
    ]);
    let list = await owner
      .req('get', `/lists/${v.listId}/versions/1/approvals`)
      .expect(200);
    expect(list.body.approvals[0]).toMatchObject({ available: true });
    expect(
      (await runOf(v)).items[0].offers.map(
        (o: { publicationId: string }) => o.publicationId,
      ),
    ).toContain(possible.publicationId);

    // Ahora la oferta ya no aparece.
    await refresh([seedOffer(A, { price: '9000' })]);
    list = await owner
      .req('get', `/lists/${v.listId}/versions/1/approvals`)
      .expect(200);
    expect(list.body.approvals[0]).toMatchObject({
      publicationId: possible.publicationId,
      available: false,
    });
    const run = await runOf(v);
    expect(
      run.items[0].offers.map(
        (o: { publicationId: string }) => o.publicationId,
      ),
    ).not.toContain(possible.publicationId);
    expect(run.items[0].approvalsUnavailable).toEqual([
      expect.objectContaining({ publicationId: possible.publicationId }),
    ]);
  });

  it('no se traslada a una versión nueva de la lista', async () => {
    const possible = seedOffer(B, { level: 'POSSIBLE', price: '7000' });
    const v1 = await seedVersion(t, owner, [
      { offers: [seedOffer(A), possible] },
    ]);
    await owner
      .req(
        'put',
        approvalUrl(v1, v1.itemIds[0] as string, possible.publicationId),
        {},
      )
      .expect(200);
    const v2 = await seedVersion(
      t,
      owner,
      [{ offers: [seedOffer(A), possible] }],
      {
        listId: v1.listId,
        number: 2,
      },
    );
    const run = await runOf(v2);
    expect(
      run.items[0].offers.map(
        (o: { publicationId: string }) => o.publicationId,
      ),
    ).not.toContain(possible.publicationId);
    expect(run.items[0].nonParticipating.count).toBe(1);
    const list = await owner
      .req('get', `/lists/${v1.listId}/versions/2/approvals`)
      .expect(200);
    expect(list.body.approvals).toEqual([]);
  });

  it('revocar no altera ejecuciones anteriores y la siguiente ya no usa la oferta', async () => {
    const possible = seedOffer(B, { level: 'POSSIBLE', price: '7000' });
    const v = await seedVersion(t, owner, [
      { offers: [seedOffer(A, { price: '10000' }), possible] },
    ]);
    const item = v.itemIds[0] as string;
    await owner
      .req('put', approvalUrl(v, item, possible.publicationId), {})
      .expect(200);
    const before = await runOf(v);
    await owner
      .req('delete', approvalUrl(v, item, possible.publicationId))
      .expect(204);
    t.clock.advance(1000);
    const after = await runOf(v);
    t.clock.reset();
    expect(
      after.items[0].offers.map(
        (o: { publicationId: string }) => o.publicationId,
      ),
    ).not.toContain(possible.publicationId);
    const stored = await owner
      .req('get', `/lists/${v.listId}/comparisons/${before.id}`)
      .expect(200);
    expect(stored.body.run).toEqual(before);
    expect(stored.body.run.approvalsUsed).toHaveLength(1);
    await owner
      .req('delete', approvalUrl(v, item, possible.publicationId))
      .expect(404);
  });

  it('no crea equivalencias ni cambia la clasificación para otros usuarios', async () => {
    const possible = seedOffer(B, { level: 'POSSIBLE', price: '7000' });
    const v = await seedVersion(t, owner, [
      { offers: [seedOffer(A), possible] },
    ]);
    const links = await t.prisma.publicationMatchLink.count();
    await owner
      .req(
        'put',
        approvalUrl(v, v.itemIds[0] as string, possible.publicationId),
        {},
      )
      .expect(200);
    expect(await t.prisma.publicationMatchLink.count()).toBe(links);
    // Otro profesional con la misma búsqueda guardada: su oferta sigue POSSIBLE
    // y sin aprobar.
    const other = await signedInUser(t, { name: 'Dr. Otro' });
    const v2 = await seedVersion(t, other, [
      { offers: [seedOffer(A), possible] },
    ]);
    const run = (await compare(other, v2).expect(201)).body.run;
    expect(run.items[0].offers).toHaveLength(1);
    expect(run.items[0].nonParticipating.byLevel.POSSIBLE).toBe(1);
  });

  it('registra quién aprobó o revocó, cuándo, el ítem, la oferta y su nivel', async () => {
    const alt = seedOffer(B, { level: 'ALTERNATIVE' });
    const v = await seedVersion(t, owner, [
      { offers: [seedOffer(A)], alternatives: [alt] },
    ]);
    const item = v.itemIds[0] as string;
    await owner
      .req('put', approvalUrl(v, item, alt.publicationId), {
        confirmNotEquivalent: true,
      })
      .expect(200);
    await owner
      .req('delete', approvalUrl(v, item, alt.publicationId))
      .expect(204);
    const events = await t.prisma.auditEvent.findMany({
      where: { action: { startsWith: 'comparison.approval' } },
      orderBy: { createdAt: 'asc' },
    });
    expect(events.map((e) => e.action)).toEqual([
      'comparison.approval.approved',
      'comparison.approval.revoked',
    ]);
    for (const event of events) {
      expect(event.actorUserId).toBe(owner.userId);
      expect(event.createdAt).toBeInstanceOf(Date);
      expect(event.metadata).toMatchObject({
        itemId: item,
        publicationId: alt.publicationId,
        level: 'ALTERNATIVE',
        versionId: v.versionId,
      });
    }
  });

  it('en una versión ajena aprobar o revocar da el mismo 404 y no crea nada', async () => {
    const possible = seedOffer(B, { level: 'POSSIBLE' });
    const v = await seedVersion(t, owner, [
      { offers: [seedOffer(A), possible] },
    ]);
    const item = v.itemIds[0] as string;
    const ghost = '6b0c2f6a-0000-4000-8000-000000000003';
    const missing = await admin
      .req(
        'put',
        approvalUrl({ listId: ghost }, item, possible.publicationId),
        {},
      )
      .expect(404);
    const attack = await admin
      .req('put', approvalUrl(v, item, possible.publicationId), {})
      .expect(404);
    expect(attack.body).toEqual(missing.body);
    expect(await t.prisma.comparisonApproval.count()).toBe(0);
    await owner
      .req('put', approvalUrl(v, item, possible.publicationId), {})
      .expect(200);
    await admin
      .req('delete', approvalUrl(v, item, possible.publicationId))
      .expect(404);
    await admin
      .req('get', `/lists/${v.listId}/versions/1/approvals`)
      .expect(404);
    expect(await t.prisma.comparisonApproval.count()).toBe(1);
  });
});
