import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  STRONG_PASSWORD,
  createTestApp,
  registrationBody,
  resetDatabase,
  type TestApp,
} from '../support/app.js';
import { signedInUser } from '../support/clinics.js';
import {
  createSupplier,
  platformAdmin,
  requestBody,
  supplierUser,
  uniqueRut,
} from '../support/suppliers.js';

let t: TestApp;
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
});

describe('HU-038 Solicitud de proveedor', () => {
  it('Enviar solicitud', async () => {
    const admin = await platformAdmin(t);
    const supplier = await supplierUser(t);
    t.mailer.clear();
    const body = requestBody({
      // Dotted RUT in, normalized RUT out.
      rut: '76.543.210-3',
      website: 'https://Insumos.example.cl',
    });

    const res = await supplier
      .req('post', '/supplier-requests', body)
      .expect(201);
    expect(res.body.request).toMatchObject({
      status: 'PENDING',
      legalName: 'Dental Insumos SpA',
      rut: '76543210-3',
      website: 'https://insumos.example.cl/',
      contactName: 'Marcela Proveedora',
      contactPhone: '+56 9 1234 5678',
      platform: 'SHOPIFY',
      message: 'Queremos publicar nuestro catálogo',
      rejectionReason: null,
    });
    const row = await t.prisma.supplierRequest.findUniqueOrThrow({
      where: { id: res.body.request.id },
    });
    expect(row.status).toBe('PENDING');
    expect(row.requesterId).toBe(supplier.userId);

    // The staff is alerted; the mail carries no secret or link token.
    const mail = t.mailer.to(admin.email);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.subject).toContain('Dental Insumos SpA');
    expect(mail[0]!.text).toContain('76543210-3');
    expect(mail[0]!.text).not.toContain('token=');

    // No panel, role or integration access: the account belongs to nothing.
    expect(await t.prisma.supplier.count()).toBe(0);
    expect(await t.prisma.supplierMembership.count()).toBe(0);
    const mine = await supplier.req('get', '/me/supplier').expect(200);
    expect(mine.body).toEqual({ supplier: null });
    await supplier.req('get', `/suppliers/${row.id}/overview`).expect(404);

    const audit = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'supplier_request.submit', result: 'success' },
    });
    expect(audit.actorUserId).toBe(supplier.userId);
    expect(JSON.stringify(audit.metadata)).not.toContain('Dental Insumos');
  });

  it('Enviar solicitud: el mensaje es opcional y la plataforma admite las cuatro opciones', async () => {
    const supplier = await supplierUser(t);
    for (const platform of ['SHOPIFY', 'WOOCOMMERCE', 'OTHER', 'NONE']) {
      const { message: _m, ...body } = requestBody({ platform });
      const res = await supplier
        .req('post', '/supplier-requests', body)
        .expect(201);
      expect(res.body.request).toMatchObject({ platform, message: null });
      await supplier
        .req('post', `/supplier-requests/${res.body.request.id}/cancel`)
        .expect(200);
    }
  });

  it('Enviar solicitud: si el correo al staff falla, la solicitud igual queda enviada', async () => {
    await platformAdmin(t);
    const supplier = await supplierUser(t);
    t.mailer.failing = true;
    try {
      await supplier
        .req('post', '/supplier-requests', requestBody())
        .expect(201);
    } finally {
      t.mailer.failing = false;
    }
    expect(await t.prisma.supplierRequest.count()).toBe(1);
  });

  it('Datos inválidos', async () => {
    const supplier = await supplierUser(t);
    const valid = requestBody();

    const missing = await supplier
      .req('post', '/supplier-requests', {})
      .expect(400);
    expect(Object.keys(missing.body.fields).sort()).toEqual([
      'contactName',
      'contactPhone',
      'legalName',
      'platform',
      'rut',
      'website',
    ]);

    const badRut = await supplier
      .req('post', '/supplier-requests', { ...valid, rut: '76123456-9' })
      .expect(400);
    expect(Object.keys(badRut.body.fields)).toEqual(['rut']);

    for (const website of [
      'http://insumos.example.cl',
      'insumos.example.cl',
      'ftp://insumos.example.cl',
    ]) {
      const res = await supplier
        .req('post', '/supplier-requests', { ...valid, website })
        .expect(400);
      expect(Object.keys(res.body.fields)).toEqual(['website']);
    }
    const badPlatform = await supplier
      .req('post', '/supplier-requests', { ...valid, platform: 'MAGENTO' })
      .expect(400);
    expect(Object.keys(badPlatform.body.fields)).toEqual(['platform']);
    const badPhone = await supplier
      .req('post', '/supplier-requests', { ...valid, contactPhone: 'llámame' })
      .expect(400);
    expect(Object.keys(badPhone.body.fields)).toEqual(['contactPhone']);

    expect(await t.prisma.supplierRequest.count()).toBe(0);
  });

  it('Una solicitud abierta a la vez', async () => {
    const supplier = await supplierUser(t);
    await supplier.req('post', '/supplier-requests', requestBody()).expect(201);
    const second = await supplier
      .req('post', '/supplier-requests', requestBody())
      .expect(409);
    expect(second.body.code).toBe('REQUEST_ALREADY_OPEN');
    expect(second.body.message).toContain('solicitud en revisión');
    expect(await t.prisma.supplierRequest.count()).toBe(1);
  });

  it('Una solicitud abierta a la vez: dos envíos simultáneos dejan una sola', async () => {
    const supplier = await supplierUser(t);
    const results = await Promise.all(
      [1, 2, 3, 4].map(() =>
        supplier.req('post', '/supplier-requests', requestBody()),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    expect(
      await t.prisma.supplierRequest.count({ where: { status: 'PENDING' } }),
    ).toBe(1);
  });

  it('Empresa ya registrada', async () => {
    const owner = await supplierUser(t, 'Dueña Actual');
    const { supplierId } = await createSupplier(t, owner);
    const registered = await t.prisma.supplier.findUniqueOrThrow({
      where: { id: supplierId },
    });
    const other = await supplierUser(t, 'Otra Cuenta');

    const res = await other
      .req('post', '/supplier-requests', requestBody({ rut: registered.rut }))
      .expect(409);
    expect(res.body.code).toBe('SUPPLIER_ALREADY_REGISTERED');
    expect(res.body.message).toContain('ya está registrada');
    expect(res.body.message).toContain('OWNER');
    // The response does not reveal who the OWNER is.
    expect(JSON.stringify(res.body)).not.toContain(owner.email);
    expect(await t.prisma.supplierRequest.count()).toBe(0);
  });

  it('Ver y cancelar la propia solicitud', async () => {
    const supplier = await supplierUser(t);
    expect(
      (await supplier.req('get', '/supplier-requests/mine').expect(200)).body,
    ).toEqual({
      request: null,
    });
    const created = await supplier
      .req('post', '/supplier-requests', requestBody())
      .expect(201);
    const id = created.body.request.id as string;

    const mine = await supplier
      .req('get', '/supplier-requests/mine')
      .expect(200);
    expect(mine.body.request).toMatchObject({ id, status: 'PENDING' });
    // The internal fields never reach the requester.
    expect(Object.keys(mine.body.request).sort()).toEqual(
      [
        'contactName',
        'contactPhone',
        'createdAt',
        'decidedAt',
        'id',
        'legalName',
        'message',
        'platform',
        'rejectionReason',
        'rut',
        'status',
        'website',
      ].sort(),
    );

    const cancelled = await supplier
      .req('post', `/supplier-requests/${id}/cancel`)
      .expect(200);
    expect(cancelled.body.request.status).toBe('CANCELLED');
    // Cancelling again is not possible and a new request can be sent.
    const again = await supplier
      .req('post', `/supplier-requests/${id}/cancel`)
      .expect(409);
    expect(again.body.code).toBe('REQUEST_NOT_PENDING');
    await supplier.req('post', '/supplier-requests', requestBody()).expect(201);
    const latest = await supplier
      .req('get', '/supplier-requests/mine')
      .expect(200);
    expect(latest.body.request.id).not.toBe(id);
    expect(latest.body.request.status).toBe('PENDING');
  });

  it('Ver y cancelar la propia solicitud: la solicitud de otra cuenta no se ve ni se cancela', async () => {
    const owner = await supplierUser(t, 'Solicitante');
    const intruder = await supplierUser(t, 'Intrusa');
    const created = await owner
      .req('post', '/supplier-requests', requestBody())
      .expect(201);
    const id = created.body.request.id as string;

    const attack = await intruder
      .req('post', `/supplier-requests/${id}/cancel`)
      .expect(404);
    const ghost = await intruder
      .req(
        'post',
        `/supplier-requests/00000000-0000-4000-8000-000000000000/cancel`,
      )
      .expect(404);
    expect(attack.body).toEqual(ghost.body);
    expect(
      (await intruder.req('get', '/supplier-requests/mine').expect(200)).body,
    ).toEqual({ request: null });
    expect(
      (await t.prisma.supplierRequest.findUniqueOrThrow({ where: { id } }))
        .status,
    ).toBe('PENDING');
  });

  it('Cuenta no autorizada', async () => {
    const professional = await signedInUser(t);
    const res = await professional
      .req('post', '/supplier-requests', requestBody())
      .expect(403);
    expect(res.body.code).toBe('ACCOUNT_TYPE_NOT_ALLOWED');
    expect(await t.prisma.supplierRequest.count()).toBe(0);

    // Not signed in at all.
    await t
      .http()
      .post('/supplier-requests')
      .set('Origin', 'http://localhost:3000')
      .send(requestBody())
      .expect(401);
  });

  it('Cuenta no autorizada: una cuenta sin verificar no entra ni envía', async () => {
    const body = registrationBody({ accountType: 'SUPPLIER', specialty: null });
    await t.http().post('/auth/register').send(body).expect(202);
    const login = await t
      .http()
      .post('/auth/login')
      .send({ email: body.email, password: STRONG_PASSWORD })
      .expect(403);
    expect(login.body.code).toBe('EMAIL_NOT_VERIFIED');

    // A session that outlives a verification flag change is refused as well.
    const supplier = await supplierUser(t);
    await t.prisma.user.update({
      where: { id: supplier.userId },
      data: { emailVerified: false },
    });
    const res = await supplier
      .req('post', '/supplier-requests', requestBody())
      .expect(403);
    expect(res.body.code).toBe('SUPPLIER_REQUEST_NOT_ALLOWED');
    expect(await t.prisma.supplierRequest.count()).toBe(0);
  });

  it('Cuenta no autorizada: quien ya pertenece a un proveedor no envía otra solicitud', async () => {
    const owner = await supplierUser(t);
    await createSupplier(t, owner);
    const res = await owner
      .req('post', '/supplier-requests', requestBody({ rut: uniqueRut() }))
      .expect(409);
    expect(res.body.code).toBe('ALREADY_SUPPLIER_MEMBER');
  });
});
