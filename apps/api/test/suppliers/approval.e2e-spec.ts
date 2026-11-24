import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { CatalogSeeder, SEEDED } from '../support/catalog.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import {
  createSupplier,
  platformAdmin,
  requestBody,
  supplierUser,
} from '../support/suppliers.js';

let t: TestApp;
let admin: Actor;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  t.mailer.clear();
  t.clock.reset();
  admin = await platformAdmin(t);
});

const submit = async (actor: Actor, overrides: Record<string, unknown> = {}) =>
  (
    await actor
      .req('post', '/supplier-requests', requestBody(overrides))
      .expect(201)
  ).body.request.id as string;
const approve = (id: string, note?: string, actor: Actor = admin) =>
  actor.req(
    'post',
    `/platform/supplier-requests/${id}/approve`,
    note ? { note } : {},
  );
const reject = (id: string, reason?: string, actor: Actor = admin) =>
  actor.req(
    'post',
    `/platform/supplier-requests/${id}/reject`,
    reason === undefined ? {} : { reason },
  );

describe('HU-039 Aprobación', () => {
  it('Cola de solicitudes', async () => {
    const a = await supplierUser(t, 'Primera');
    const b = await supplierUser(t, 'Segunda');
    const c = await supplierUser(t, 'Tercera');
    // Insert in a different order than their age to prove the ordering.
    const idC = await submit(c, { legalName: 'Tercera SpA' });
    const idA = await submit(a, { legalName: 'Primera SpA' });
    const idB = await submit(b, { legalName: 'Segunda SpA' });
    const base = Date.now();
    for (const [id, minutes] of [
      [idA, 30],
      [idB, 20],
      [idC, 10],
    ] as const) {
      await t.prisma.supplierRequest.update({
        where: { id },
        data: { createdAt: new Date(base - minutes * 60_000) },
      });
    }
    // An already decided request does not show up in the PENDING queue.
    const done = await supplierUser(t, 'Decidida');
    const doneId = await submit(done, { legalName: 'Decidida SpA' });
    await done.req('post', `/supplier-requests/${doneId}/cancel`).expect(200);

    const queue = await admin
      .req('get', '/platform/supplier-requests')
      .expect(200);
    expect(queue.body.requests.map((r: { id: string }) => r.id)).toEqual([
      idA,
      idB,
      idC,
    ]);
    // Every datum of the request, plus who sent it.
    expect(queue.body.requests[0]).toMatchObject({
      status: 'PENDING',
      legalName: 'Primera SpA',
      website: 'https://insumos.example.cl/',
      contactName: 'Marcela Proveedora',
      contactPhone: '+56 9 1234 5678',
      platform: 'SHOPIFY',
      message: 'Queremos publicar nuestro catálogo',
      requester: { id: a.userId, name: 'Primera', email: a.email },
    });
    expect(queue.body.requests[0].rut).toMatch(/^\d{7,8}-[\dK]$/);

    const cancelled = await admin
      .req('get', '/platform/supplier-requests?status=CANCELLED')
      .expect(200);
    expect(cancelled.body.requests.map((r: { id: string }) => r.id)).toEqual([
      doneId,
    ]);
  });

  it('Aprobar', async () => {
    const requester = await supplierUser(t, 'Futura Dueña');
    const id = await submit(requester, {
      legalName: 'Insumos Dentales Sur SpA',
      rut: '76.543.210-3',
      platform: 'WOOCOMMERCE',
    });
    t.mailer.clear();

    const res = await approve(id, 'Documentación revisada por teléfono').expect(
      200,
    );
    expect(res.body.request).toMatchObject({ status: 'APPROVED' });

    const request = await t.prisma.supplierRequest.findUniqueOrThrow({
      where: { id },
    });
    expect(request).toMatchObject({
      status: 'APPROVED',
      decidedById: admin.userId,
      decisionNote: 'Documentación revisada por teléfono',
    });
    const supplier = await t.prisma.supplier.findUniqueOrThrow({
      where: { id: request.supplierId! },
      include: { memberships: true, subscriptionPeriods: true, sources: true },
    });
    expect(supplier).toMatchObject({
      name: 'Insumos Dentales Sur SpA',
      kind: 'ASSOCIATE',
      rut: '76543210-3',
      website: 'https://insumos.example.cl/',
      contactName: 'Marcela Proveedora',
      platform: 'WOOCOMMERCE',
    });
    // The requester is the OWNER, and there is nothing paid yet.
    expect(supplier.memberships).toEqual([
      expect.objectContaining({ userId: requester.userId, role: 'OWNER' }),
    ]);
    expect(supplier.subscriptionPeriods).toHaveLength(0);
    expect(supplier.sources).toHaveLength(0);

    // The requester is told by email, without the internal note.
    const mail = t.mailer.to(requester.email);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.subject).toContain('aprobada');
    expect(mail[0]!.text).not.toContain('Documentación revisada');
    const audit = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'supplier_request.approve' },
    });
    expect(audit).toMatchObject({
      actorUserId: admin.userId,
      targetId: id,
      result: 'success',
    });
    expect(JSON.stringify(audit.metadata)).not.toContain('Documentación');

    // Panel and integrations stay inactive until HU-040.
    const mine = await requester.req('get', '/me/supplier').expect(200);
    expect(mine.body.supplier).toMatchObject({
      id: supplier.id,
      role: 'OWNER',
      subscription: { state: 'NONE' },
    });
    const overview = await requester
      .req('get', `/suppliers/${supplier.id}/overview`)
      .expect(403);
    expect(overview.body.code).toBe('SUBSCRIPTION_REQUIRED');
    const status = await requester
      .req('get', `/suppliers/${supplier.id}/subscription`)
      .expect(200);
    expect(status.body.subscription.state).toBe('NONE');
    // The internal note is not part of what the requester can read.
    const own = await requester
      .req('get', '/supplier-requests/mine')
      .expect(200);
    expect(JSON.stringify(own.body)).not.toContain('Documentación');
    expect(own.body.request.status).toBe('APPROVED');
  });

  it('Aprobar: una solicitud ya decidida no se puede decidir de nuevo', async () => {
    const requester = await supplierUser(t);
    const id = await submit(requester);
    await approve(id).expect(200);
    const again = await approve(id).expect(409);
    expect(again.body.code).toBe('REQUEST_NOT_PENDING');
    const rejected = await reject(id, 'Tarde').expect(409);
    expect(rejected.body.code).toBe('REQUEST_NOT_PENDING');
    expect(await t.prisma.supplier.count()).toBe(1);
  });

  it('Aprobar: no se aprueba si la cuenta solicitante ya pertenece a otro proveedor', async () => {
    const requester = await supplierUser(t);
    const id = await submit(requester);
    // Joined another supplier by invitation while the request was open.
    const other = await supplierUser(t, 'Otra Dueña');
    const { supplierId } = await createSupplier(t, other);
    await t.prisma.supplierMembership.create({
      data: { supplierId, userId: requester.userId, role: 'VIEWER' },
    });
    const res = await approve(id).expect(409);
    expect(res.body.code).toBe('ALREADY_SUPPLIER_MEMBER');
    expect(await t.prisma.supplier.count()).toBe(1);
    expect(
      (await t.prisma.supplierRequest.findUniqueOrThrow({ where: { id } }))
        .status,
    ).toBe('PENDING');
  });

  it('Rechazar', async () => {
    const requester = await supplierUser(t);
    const id = await submit(requester, { legalName: 'Empresa Dudosa SpA' });
    t.mailer.clear();

    const res = await reject(id, 'No pudimos validar la razón social').expect(
      200,
    );
    expect(res.body.request.status).toBe('REJECTED');
    const row = await t.prisma.supplierRequest.findUniqueOrThrow({
      where: { id },
    });
    expect(row).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'No pudimos validar la razón social',
      decidedById: admin.userId,
    });
    expect(await t.prisma.supplier.count()).toBe(0);
    // The reason travels by email and the requester can read it.
    const mail = t.mailer.to(requester.email);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.text).toContain('No pudimos validar la razón social');
    const own = await requester
      .req('get', '/supplier-requests/mine')
      .expect(200);
    expect(own.body.request).toMatchObject({
      status: 'REJECTED',
      rejectionReason: 'No pudimos validar la razón social',
    });
    expect(
      await t.prisma.auditEvent.count({
        where: { action: 'supplier_request.reject', actorUserId: admin.userId },
      }),
    ).toBe(1);
    // It can apply again right away, without a waiting period.
    await requester
      .req('post', '/supplier-requests', requestBody())
      .expect(201);
  });

  it('Rechazo sin motivo', async () => {
    const requester = await supplierUser(t);
    const id = await submit(requester);
    for (const reason of [undefined, '', '   ']) {
      const res = await reject(id, reason).expect(400);
      expect(Object.keys(res.body.fields)).toEqual(['reason']);
    }
    expect(
      (await t.prisma.supplierRequest.findUniqueOrThrow({ where: { id } }))
        .status,
    ).toBe('PENDING');
    expect(
      t.mailer
        .to(requester.email)
        .filter((m) => m.subject.includes('no fue aprobada')),
    ).toHaveLength(0);
  });

  it('Aprobación no implica pago: su clasificación y posición son las de cualquier proveedor', async () => {
    const seeder = new CatalogSeeder(t.prisma);
    await seeder.loadCanonical();
    const external = await seeder.source('Fuente Externa', 'EXTERNAL');
    const requester = await supplierUser(t);
    const id = await submit(requester, { legalName: 'Recién Aprobada SpA' });
    await approve(id).expect(200);
    const approved = await t.prisma.supplier.findFirstOrThrow({
      where: { name: 'Recién Aprobada SpA' },
    });
    const source = await t.prisma.source.create({
      data: {
        supplierId: approved.id,
        name: 'Sitio público',
        kind: 'FILE_IMPORT',
      },
    });
    // The same product from an external supplier and from the new one.
    const item = { ...SEEDED.external.flowA2 };
    await seeder.publish(external.sourceId, [item]);
    await seeder.publish(source.id, [{ ...item, id: 'nueva-flow-a2' }]);

    const search = await t
      .http()
      .post('/search')
      .send({ query: 'Resina Ejemplo Flow A2' })
      .expect(200);
    type Offer = { level: string; supplierName: string };
    const offers = (search.body.results as Array<{ offers: Offer[] }>).flatMap(
      (group) => group.offers,
    );
    const mine = offers.filter((o) => o.supplierName === approved.name);
    const theirs = offers.filter((o) => o.supplierName !== approved.name);
    expect(mine).toHaveLength(1);
    expect(theirs).toHaveLength(1);
    // Same classification; nothing in the offer says who pays.
    expect(mine[0]!.level).toBe(theirs[0]!.level);
    expect(JSON.stringify(search.body)).not.toMatch(
      /subscription|ASSOCIATE|asociado/i,
    );
  });

  it('Conflicto de interés: el administrador que envió la solicitud no puede decidirla', async () => {
    const staffRequester = await supplierUser(t, 'Staff Solicitante');
    await t.prisma.platformRoleAssignment.create({
      data: { userId: staffRequester.userId, role: 'PLATFORM_ADMIN' },
    });
    const id = await submit(staffRequester);
    for (const decision of [
      approve(id, undefined, staffRequester),
      reject(id, 'Sí', staffRequester),
    ]) {
      const res = await decision.expect(403);
      expect(res.body.code).toBe('CONFLICT_OF_INTEREST');
    }
    expect(
      (await t.prisma.supplierRequest.findUniqueOrThrow({ where: { id } }))
        .status,
    ).toBe('PENDING');
    expect(await t.prisma.supplier.count()).toBe(0);
    expect(
      await t.prisma.auditEvent.count({
        where: {
          action: 'supplier_request.decide',
          result: 'conflict_of_interest',
          actorUserId: staffRequester.userId,
        },
      }),
    ).toBe(2);
    // Another admin can decide it.
    await approve(id).expect(200);
  });

  it('Conflicto de interés: un administrador con un rol en un proveedor no decide solicitudes', async () => {
    const staffMember = await supplierUser(t, 'Staff con Proveedor');
    await t.prisma.platformRoleAssignment.create({
      data: { userId: staffMember.userId, role: 'PLATFORM_ADMIN' },
    });
    await createSupplier(t, staffMember);
    const requester = await supplierUser(t);
    const id = await submit(requester);
    const res = await approve(id, undefined, staffMember).expect(403);
    expect(res.body.code).toBe('CONFLICT_OF_INTEREST');
    await reject(id, 'x', staffMember).expect(403);
    expect(
      (await t.prisma.supplierRequest.findUniqueOrThrow({ where: { id } }))
        .status,
    ).toBe('PENDING');
    expect(await t.prisma.supplier.count()).toBe(1);
  });

  it('RUT aprobado en paralelo', async () => {
    const first = await supplierUser(t, 'Primera Solicitante');
    const second = await supplierUser(t, 'Segunda Solicitante');
    const rut = '76.543.210-3';
    const idFirst = await submit(first, {
      rut,
      legalName: 'Misma Empresa SpA',
    });
    const idSecond = await submit(second, {
      rut,
      legalName: 'Misma Empresa SpA',
    });

    const secondAdmin = await platformAdmin(t, 'Segundo Admin');
    const [a, b] = await Promise.all([
      approve(idFirst),
      approve(idSecond, undefined, secondAdmin),
    ]);
    expect([a.status, b.status].sort((x, y) => x - y)).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.code).toBe('SUPPLIER_ALREADY_REGISTERED');
    expect(loser.body.message).toContain('ya está registrada');
    expect(
      await t.prisma.supplier.count({ where: { rut: '76543210-3' } }),
    ).toBe(1);
    expect(await t.prisma.supplierMembership.count()).toBe(1);
    // The loser stays PENDING (it can be rejected) and cannot be approved later.
    const pending = await t.prisma.supplierRequest.findMany({
      where: { status: 'PENDING' },
    });
    expect(pending).toHaveLength(1);
    const again = await approve(pending[0]!.id).expect(409);
    expect(again.body.code).toBe('SUPPLIER_ALREADY_REGISTERED');
    await reject(pending[0]!.id, 'La empresa ya está registrada').expect(200);
  });

  it('RUT aprobado en paralelo: la segunda ya no se puede aprobar (secuencial)', async () => {
    const first = await supplierUser(t, 'Primera');
    const second = await supplierUser(t, 'Segunda');
    const idFirst = await submit(first, { rut: '76.543.210-3' });
    const idSecond = await submit(second, { rut: '76543210-3' });
    await approve(idFirst).expect(200);
    const res = await approve(idSecond).expect(409);
    expect(res.body.code).toBe('SUPPLIER_ALREADY_REGISTERED');
  });

  it('Sin rol de administrador', async () => {
    const requester = await supplierUser(t);
    const id = await submit(requester);
    const professional = await signedInUser(t);
    const reviewer = await signedInUser(t, { name: 'Revisor' });
    await t.prisma.platformRoleAssignment.create({
      data: { userId: reviewer.userId, role: 'CATALOG_REVIEWER' },
    });
    const missing = { body: { statusCode: 404, message: 'Not Found' } };

    for (const actor of [professional, requester, reviewer]) {
      const queue = await actor
        .req('get', '/platform/supplier-requests')
        .expect(404);
      expect(queue.body).toEqual(missing.body);
      await actor
        .req('post', `/platform/supplier-requests/${id}/approve`, {})
        .expect(404);
      await actor
        .req('post', `/platform/supplier-requests/${id}/reject`, {
          reason: 'x',
        })
        .expect(404);
      await actor.req('get', '/platform/suppliers').expect(404);
    }
    await t.http().get('/platform/supplier-requests').expect(401);
    expect(
      (await t.prisma.supplierRequest.findUniqueOrThrow({ where: { id } }))
        .status,
    ).toBe('PENDING');
    expect(await t.prisma.supplier.count()).toBe(0);
  });

  it('Sin rol de administrador: revocar el rol surte efecto en la siguiente solicitud', async () => {
    await admin.req('get', '/platform/supplier-requests').expect(200);
    await t.prisma.platformRoleAssignment.deleteMany({
      where: { userId: admin.userId },
    });
    await admin.req('get', '/platform/supplier-requests').expect(404);
  });
});
