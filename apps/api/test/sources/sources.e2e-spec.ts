import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import {
  createPrivateSource,
  createSupplier,
  platformAdmin,
  supplierUser,
} from '../support/suppliers.js';

describe('HU-030 Fuentes', () => {
  let t: TestApp;
  let admin: Actor;
  let supplierId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    admin = await platformAdmin(t);
    const owner = await supplierUser(t, 'Dueña de Alfa');
    ({ supplierId } = await createSupplier(t, owner, {
      name: 'Proveedor Alfa SpA',
    }));
  });

  const register = (body: Record<string, unknown>) =>
    admin.req('post', '/platform/sources', {
      supplierId,
      name: 'Fuente de prueba',
      kind: 'PUBLIC',
      domain: 'https://tienda.example.cl',
      ...body,
    });
  const audit = (action: string) =>
    t.prisma.auditEvent.findMany({ where: { action } });

  describe('Registrar una fuente', () => {
    it.each([
      ['SHOPIFY', 'ACTIVE', 'PRIVATE'],
      ['WOOCOMMERCE', 'ACTIVE', 'PRIVATE'],
      ['PUBLIC', 'PENDING_VERIFICATION', 'PUBLIC'],
      ['FILE_IMPORT', 'ACTIVE', 'MANUAL'],
    ])(
      'una fuente %s con dominio https queda con su dominio normalizado, su política, el estado inicial %s y auditoría',
      async (kind, status, mode) => {
        const res = await register({
          kind,
          domain: ' HTTPS://Tienda.Example.CL:443/Productos?x=1 ',
        }).expect(201);
        expect(res.body.source).toMatchObject({
          kind,
          status,
          domain: 'tienda.example.cl',
          supplier: { id: supplierId, name: 'Proveedor Alfa SpA' },
          syncPolicy: { mode },
        });
        const [event] = await audit('source.registered');
        expect(event).toMatchObject({
          actorUserId: admin.userId,
          targetId: res.body.source.id,
        });
      },
    );

    it('un dominio internacional se guarda en punycode', async () => {
      const res = await register({
        kind: 'SHOPIFY',
        domain: 'https://bücher.example',
      }).expect(201);
      expect(res.body.source.domain).toBe('xn--bcher-kva.example');
    });

    it.each([
      'http://tienda.cl',
      'tienda.cl',
      'https://127.0.0.1/',
      'https://usuario:clave@tienda.cl',
    ])('rechaza el dominio %s', async (domain) => {
      const res = await register({ domain }).expect(400);
      expect(res.body.code).toBe('INVALID_DOMAIN');
      expect(await t.prisma.source.count()).toBe(0);
    });

    it('rechaza datos incompletos con errores por campo', async () => {
      const res = await admin
        .req('post', '/platform/sources', { kind: 'PUBLIC' })
        .expect(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(Object.keys(res.body.fields).sort()).toEqual(
        ['domain', 'name', 'supplierId'].sort(),
      );
    });

    it('un proveedor inexistente responde 404', async () => {
      await register({
        supplierId: '00000000-0000-4000-8000-000000000000',
      }).expect(404);
    });
  });

  describe('Fuente pública sin permiso', () => {
    it('queda en PENDING_VERIFICATION sin evidencia y no sincroniza', async () => {
      const created = await register({}).expect(201);
      const res = await admin
        .req('get', `/platform/sources/${created.body.source.id}`)
        .expect(200);
      expect(res.body.source).toMatchObject({
        status: 'PENDING_VERIFICATION',
        evidence: [],
        evidenceExpiresAt: null,
        recentRuns: [],
      });
    });
  });

  describe('Activar una fuente pública', () => {
    it('registra la base, la evidencia, la fecha y la identidad de quien verificó, pasa a ACTIVE y lo audita', async () => {
      const id = (await register({}).expect(201)).body.source.id as string;
      const res = await admin
        .req('post', `/platform/sources/${id}/activate`, {
          basis: 'TERMS_AND_ROBOTS',
          reference: 'https://tienda.example.cl/terminos — sin prohibición',
          verifiedAt: '2026-11-20',
        })
        .expect(200);
      expect(res.body.source.status).toBe('ACTIVE');
      expect(res.body.source.evidence).toEqual([
        expect.objectContaining({
          basis: 'TERMS_AND_ROBOTS',
          reference: 'https://tienda.example.cl/terminos — sin prohibición',
          verifiedAt: '2026-11-20T00:00:00.000Z',
          verifiedBy: { id: admin.userId, name: admin.name },
        }),
      ]);
      expect(res.body.source.evidenceExpiresAt).toBe(
        '2027-02-18T00:00:00.000Z',
      );
      const [event] = await audit('source.activated');
      expect(event).toMatchObject({ actorUserId: admin.userId, targetId: id });
      expect(event?.metadata).toMatchObject({
        basis: 'TERMS_AND_ROBOTS',
        from: 'PENDING_VERIFICATION',
        to: 'ACTIVE',
      });
    });

    it.each([
      [{ basis: 'OTRA', reference: 'x' }],
      [{ basis: 'WRITTEN_PERMISSION' }],
      [{ basis: 'WRITTEN_PERMISSION', reference: '' }],
      [{ basis: 'WRITTEN_PERMISSION', reference: 'ok', verifiedAt: 'ayer' }],
    ])('rechaza la evidencia inválida %j sin activar', async (body) => {
      const id = (await register({}).expect(201)).body.source.id as string;
      await admin
        .req('post', `/platform/sources/${id}/activate`, body)
        .expect(400);
      const res = await admin.req('get', `/platform/sources/${id}`).expect(200);
      expect(res.body.source.status).toBe('PENDING_VERIFICATION');
    });

    it('una fecha futura se rechaza', async () => {
      const id = (await register({}).expect(201)).body.source.id as string;
      const res = await admin
        .req('post', `/platform/sources/${id}/activate`, {
          basis: 'WRITTEN_PERMISSION',
          reference: 'Carta',
          verifiedAt: '2099-01-01',
        })
        .expect(400);
      expect(res.body.code).toBe('EVIDENCE_IN_FUTURE');
    });

    it('solo las fuentes públicas necesitan evidencia', async () => {
      const id = (await register({ kind: 'SHOPIFY' }).expect(201)).body.source
        .id as string;
      const res = await admin
        .req('post', `/platform/sources/${id}/activate`, {
          basis: 'WRITTEN_PERMISSION',
          reference: 'Carta',
        })
        .expect(409);
      expect(res.body.code).toBe('NOT_PUBLIC_SOURCE');
    });
  });

  describe('Pausar y reanudar', () => {
    const activePublic = async () => {
      const id = (await register({}).expect(201)).body.source.id as string;
      await admin
        .req('post', `/platform/sources/${id}/activate`, {
          basis: 'WRITTEN_PERMISSION',
          reference: 'Carta firmada',
        })
        .expect(200);
      return id;
    };

    it('cambia de estado con un motivo, queda auditado y se puede reanudar', async () => {
      const id = await activePublic();
      const paused = await admin
        .req('post', `/platform/sources/${id}/pause`, {
          reason: 'El proveedor pidió una pausa',
        })
        .expect(200);
      expect(paused.body.source).toMatchObject({
        status: 'PAUSED',
        statusReason: 'El proveedor pidió una pausa',
      });
      const resumed = await admin
        .req('post', `/platform/sources/${id}/resume`, {
          reason: 'Se resolvió',
        })
        .expect(200);
      expect(resumed.body.source).toMatchObject({
        status: 'ACTIVE',
        statusReason: null,
      });
      const [pauseEvent] = await audit('source.paused');
      const [resumeEvent] = await audit('source.resumed');
      expect(pauseEvent).toMatchObject({
        actorUserId: admin.userId,
        targetId: id,
      });
      expect(pauseEvent?.metadata).toMatchObject({
        from: 'ACTIVE',
        to: 'PAUSED',
        reason: 'El proveedor pidió una pausa',
      });
      expect(resumeEvent?.metadata).toMatchObject({
        from: 'PAUSED',
        to: 'ACTIVE',
        reason: 'Se resolvió',
      });
    });

    it.each(['pause', 'resume'])(
      'el motivo es obligatorio al hacer %s',
      async (action) => {
        const id = await activePublic();
        if (action === 'resume') {
          await admin
            .req('post', `/platform/sources/${id}/pause`, { reason: 'Pausa' })
            .expect(200);
        }
        for (const body of [{}, { reason: '' }, { reason: '   ' }]) {
          const res = await admin
            .req('post', `/platform/sources/${id}/${action}`, body)
            .expect(400);
          expect(res.body.code).toBe('VALIDATION_FAILED');
        }
        const expected = action === 'resume' ? 'PAUSED' : 'ACTIVE';
        expect(
          (await admin.req('get', `/platform/sources/${id}`)).body.source
            .status,
        ).toBe(expected);
      },
    );

    it('no se pausa lo que no está activo ni se reanuda lo que no está pausado', async () => {
      const pending = (await register({}).expect(201)).body.source.id as string;
      const refused = await admin
        .req('post', `/platform/sources/${pending}/pause`, { reason: 'Prueba' })
        .expect(409);
      expect(refused.body.code).toBe('INVALID_STATE');
      await admin
        .req('post', `/platform/sources/${pending}/activate`, {
          basis: 'WRITTEN_PERMISSION',
          reference: 'Carta firmada',
        })
        .expect(200);
      await admin
        .req('post', `/platform/sources/${pending}/resume`, {
          reason: 'Prueba',
        })
        .expect(409);
    });

    it('una fuente pública pausada con la evidencia vencida queda pendiente de verificación (HU-058)', async () => {
      const id = await activePublic();
      await admin
        .req('post', `/platform/sources/${id}/pause`, { reason: 'Pausa' })
        .expect(200);
      // Terms-based evidence that is more than 90 days old.
      await t.prisma.sourcePermissionEvidence.deleteMany({
        where: { sourceId: id },
      });
      await t.prisma.sourcePermissionEvidence.create({
        data: {
          sourceId: id,
          basis: 'TERMS_AND_ROBOTS',
          reference: 'Términos revisados',
          verifiedAt: new Date(t.clock.now().getTime() - 120 * 86_400_000),
        },
      });
      const res = await admin
        .req('post', `/platform/sources/${id}/resume`, { reason: 'Seguimos' })
        .expect(200);
      expect(res.body.source.status).toBe('PENDING_VERIFICATION');
    });
  });

  describe('Dominio duplicado', () => {
    it('rechaza otra fuente PUBLIC del mismo dominio, aunque cambien mayúsculas, puerto o ruta', async () => {
      await register({}).expect(201);
      for (const domain of [
        'https://tienda.example.cl',
        'https://TIENDA.example.cl:8443/otra',
      ]) {
        const res = await register({ domain }).expect(409);
        expect(res.body.code).toBe('DOMAIN_ALREADY_REGISTERED');
      }
      expect(await t.prisma.source.count()).toBe(1);
    });

    it('sí permite una fuente PUBLIC y una integración privada para el mismo dominio', async () => {
      await register({}).expect(201);
      await register({ kind: 'SHOPIFY', name: 'Tienda Shopify' }).expect(201);
      await register({ kind: 'WOOCOMMERCE', name: 'Tienda Woo' }).expect(201);
      expect(await t.prisma.source.count()).toBe(3);
    });
  });

  describe('Política de sincronización', () => {
    it('cada fuente guarda su política: privadas con reconciliación de 24 horas, públicas una vez cada 24 horas a 1 solicitud por segundo', async () => {
      const shopify = await register({ kind: 'SHOPIFY' }).expect(201);
      const woo = await register({
        kind: 'WOOCOMMERCE',
        domain: 'https://woo.example.cl',
      }).expect(201);
      const pub = await register({
        domain: 'https://publico.example.cl',
        productPaths: ['/productos/'],
      }).expect(201);
      expect(shopify.body.source.syncPolicy).toMatchObject({
        mode: 'PRIVATE',
        webhooks: true,
        fullReconciliationEveryHours: 24,
      });
      expect(woo.body.source.syncPolicy).toMatchObject({
        mode: 'PRIVATE',
        webhooks: false,
        fullReconciliationEveryHours: 24,
      });
      expect(pub.body.source.syncPolicy).toMatchObject({
        mode: 'PUBLIC',
        minIntervalHours: 24,
        requestsPerSecond: 1,
        productPaths: ['/productos/'],
      });
    });
  });

  describe('Listado y detalle', () => {
    it('lista y filtra, y el detalle nunca incluye credenciales (solo si existen)', async () => {
      await register({}).expect(201);
      const { sourceId } = await createPrivateSource(t, supplierId);
      const all = await admin.req('get', '/platform/sources').expect(200);
      expect(all.body.sources).toHaveLength(2);
      const filtered = await admin
        .req('get', '/platform/sources?kind=PUBLIC&status=PENDING_VERIFICATION')
        .expect(200);
      expect(filtered.body.sources).toHaveLength(1);
      await admin.req('get', '/platform/sources?kind=NOPE').expect(400);
      const detail = await admin
        .req('get', `/platform/sources/${sourceId}`)
        .expect(200);
      expect(detail.body.source.hasCredential).toBe(true);
      expect(JSON.stringify(detail.body)).not.toMatch(/ciphertext|opaque/i);
    });

    it('el detalle muestra las ejecuciones recientes sin contenido', async () => {
      const { sourceId } = await createPrivateSource(t, supplierId);
      await t.prisma.syncRun.create({
        data: {
          sourceId,
          status: 'FAILED',
          attempt: 3,
          errorCode: 'HTTP_503',
          failureKind: 'TRANSIENT',
          errors: 2,
          errorCodes: { MAPPING_FAILED: 2 },
        },
      });
      const detail = await admin
        .req('get', `/platform/sources/${sourceId}`)
        .expect(200);
      expect(detail.body.source.recentRuns).toEqual([
        expect.objectContaining({
          status: 'FAILED',
          attempt: 3,
          errorCode: 'HTTP_503',
          errors: 2,
          errorCodes: { MAPPING_FAILED: 2 },
        }),
      ]);
    });
  });

  describe('Sin rol de administrador de plataforma', () => {
    it('el backend rechaza con un 404 idéntico al de una ruta inexistente, sin revelar las fuentes ni cambiar nada', async () => {
      const id = (await register({}).expect(201)).body.source.id as string;
      const before = JSON.stringify(
        await t.prisma.source.findMany({ orderBy: { id: 'asc' } }),
      );
      const professional = await signedInUser(t, { name: 'Profesional' });
      const reviewer = await signedInUser(t, { name: 'Revisora' });
      await t.prisma.platformRoleAssignment.create({
        data: { userId: reviewer.userId, role: 'CATALOG_REVIEWER' },
      });
      const owner = await supplierUser(t, 'Otro dueño');
      const requests: [string, string, unknown?][] = [
        ['get', '/platform/sources'],
        ['get', `/platform/sources/${id}`],
        [
          'post',
          '/platform/sources',
          {
            supplierId,
            name: 'x',
            kind: 'PUBLIC',
            domain: 'https://x.example.cl',
          },
        ],
        [
          'post',
          `/platform/sources/${id}/activate`,
          { basis: 'WRITTEN_PERMISSION', reference: 'Carta' },
        ],
        ['post', `/platform/sources/${id}/pause`, { reason: 'Prueba' }],
        ['post', `/platform/sources/${id}/resume`, { reason: 'Prueba' }],
      ];
      const missing = await professional
        .req('get', '/platform/sources/00000000-0000-4000-8000-000000000000')
        .expect(404);
      for (const actor of [professional, reviewer, owner]) {
        for (const [method, path, body] of requests) {
          const res = await actor.req(method as 'get', path, body);
          expect(res.status, `${method} ${path}`).toBe(404);
          expect(res.body).toEqual(missing.body);
          expect(JSON.stringify(res.body)).not.toContain('tienda.example.cl');
        }
      }
      for (const [method, path, body] of requests) {
        const anonymous = t
          .http()
          [method as 'get'](path)
          .set('Origin', 'http://localhost:3000');
        const res = await (body ? anonymous.send(body as object) : anonymous);
        expect(res.status).toBe(401);
      }
      expect(
        JSON.stringify(
          await t.prisma.source.findMany({ orderBy: { id: 'asc' } }),
        ),
      ).toBe(before);
    });

    it('un administrador de plataforma revocado pierde el acceso de inmediato', async () => {
      await register({}).expect(201);
      await t.prisma.platformRoleAssignment.deleteMany({
        where: { userId: admin.userId },
      });
      await admin.req('get', '/platform/sources').expect(404);
    });
  });
});
