import { HttpRobotsPolicy } from '@dentsupply/egress';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import {
  ConnectorRegistry,
  SourceRegistryError,
  type SyncExecutor,
} from '../src/index.js';
import { resetDatabase } from './support/harness.js';
import {
  SITE,
  TestStoreConnector,
  createAdmin,
  createSyncHarness,
  json,
  realEgressTo,
  startMockServer,
  storeMapper,
  type MockServer,
  type SyncHarness,
} from './support/sync-harness.js';

const s: SyncHarness = createSyncHarness();
const { h } = s;
let server: MockServer;
let adminId: string;
let supplierId: string;
let robotsTxt = 'User-agent: *\nAllow: /\n';
let robotsStatus = 200;

const DAY_MS = 24 * 3_600_000;

beforeAll(async () => {
  server = await startMockServer((req, res) => {
    if (req.url === '/robots.txt') {
      res.writeHead(robotsStatus, { 'content-type': 'text/plain' });
      res.end(robotsStatus === 200 ? robotsTxt : 'error');
      return;
    }
    json(res, 200, {
      items: [
        { id: 'p1', name: 'Resina Ejemplo Flow A2 jeringa 4 g', price: 12990 },
      ],
    });
  });
});
afterAll(async () => {
  await server.close();
  await h.close();
});

let connector: TestStoreConnector;
let executor: SyncExecutor;

beforeEach(async () => {
  await resetDatabase(h.prisma);
  h.clock.set(new Date().toISOString());
  robotsTxt = 'User-agent: *\nAllow: /\n';
  robotsStatus = 200;
  server.requests.length = 0;
  s.mailer.sent.length = 0;
  adminId = (await createAdmin(h, 'Admin Uno')).id;
  supplierId = (
    await h.prisma.supplier.create({
      data: { name: 'Proveedor Ejemplo', kind: 'EXTERNAL' },
    })
  ).id;
  const egress = realEgressTo(server);
  connector = new TestStoreConnector(egress, storeMapper('PUBLIC', 'public@1'));
  const connectors = new ConnectorRegistry().register('PUBLIC', connector);
  executor = s.executorWith({
    robots: new HttpRobotsPolicy(egress),
    connectors,
  });
});
afterEach(() => {
  server.requests.length = 0;
});

const registerPublic = (domain = `https://${SITE}`) =>
  s.registry.register(adminId, {
    supplierId,
    name: 'Sitio público',
    kind: 'PUBLIC',
    domain,
    productPaths: ['/products/'],
  });

const activate = (
  sourceId: string,
  basis: 'WRITTEN_PERMISSION' | 'TERMS_AND_ROBOTS' = 'TERMS_AND_ROBOTS',
) =>
  s.registry.recordEvidence(adminId, sourceId, {
    basis,
    reference: 'https://tienda.example.test/terminos (sin prohibición)',
  });

const runs = (sourceId: string) =>
  h.prisma.syncRun.findMany({ where: { sourceId } });
const audit = (action: string) =>
  h.prisma.auditEvent.findMany({ where: { action } });

describe('HU-030 Registrar una fuente', () => {
  it.each([
    ['SHOPIFY', 'ACTIVE', true, 'PRIVATE'],
    ['WOOCOMMERCE', 'ACTIVE', true, 'PRIVATE'],
    ['PUBLIC', 'PENDING_VERIFICATION', false, 'PUBLIC'],
    ['FILE_IMPORT', 'ACTIVE', false, 'MANUAL'],
  ] as const)(
    'una fuente %s queda con su dominio normalizado, su política y el estado inicial %s',
    async (kind, status, isPrivate, mode) => {
      const source = await s.registry.register(adminId, {
        supplierId,
        name: `Fuente ${kind}`,
        kind,
        domain: ' HTTPS://Tienda.EXAMPLE.test:443/Productos?x=1 ',
      });
      expect(source).toMatchObject({
        kind,
        status,
        isPrivateIntegration: isPrivate,
        domain: 'tienda.example.test',
        supplier: { id: supplierId },
      });
      expect(source.syncPolicy.mode).toBe(mode);
      const events = await audit('source.registered');
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        actorUserId: adminId,
        targetId: source.id,
      });
    },
  );

  it('un dominio internacional se guarda en punycode', async () => {
    const source = await s.registry.register(adminId, {
      supplierId,
      name: 'Fuente IDN',
      kind: 'SHOPIFY',
      domain: 'https://Dentálñ.example.cl',
    });
    expect(source.domain).toBe('xn--dentl-0qa7i.example.cl');
  });

  it.each([
    'http://tienda.example.test',
    'tienda.example.test',
    'https://127.0.0.1',
    'https://[::1]/',
    'https://usuario:clave@tienda.example.test',
    'ftp://tienda.example.test',
    'https://localhost',
    '',
  ])('rechaza el dominio %j', async (domain) => {
    await expect(
      s.registry.register(adminId, {
        supplierId,
        name: 'Mala',
        kind: 'PUBLIC',
        domain,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_DOMAIN' });
    expect(await h.prisma.source.count()).toBe(0);
  });

  it('un proveedor inexistente se rechaza', async () => {
    await expect(
      s.registry.register(adminId, {
        supplierId: '00000000-0000-4000-8000-000000000000',
        name: 'x',
        kind: 'PUBLIC',
        domain: `https://${SITE}`,
      }),
    ).rejects.toMatchObject({ code: 'SUPPLIER_NOT_FOUND' });
  });

  it('una integración privada de un proveedor suspendido nace suspendida', async () => {
    await h.prisma.supplier.update({
      where: { id: supplierId },
      data: { status: 'SUSPENDED' },
    });
    const source = await s.registry.register(adminId, {
      supplierId,
      name: 'Tienda',
      kind: 'SHOPIFY',
      domain: 'https://tienda.myshopify.com',
    });
    expect(source.status).toBe('SUSPENDED');
  });
});

describe('HU-030 Fuente pública sin permiso', () => {
  it('queda en PENDING_VERIFICATION y ninguna sincronización puede ejecutarse', async () => {
    const source = await registerPublic();
    expect(source.status).toBe('PENDING_VERIFICATION');
    const outcome = await executor.execute({ sourceId: source.id });
    expect(outcome).toEqual({
      status: 'SKIPPED',
      sourceId: source.id,
      reason: 'SOURCE_PENDING_VERIFICATION',
    });
    expect(connector.contexts).toHaveLength(0);
    expect(server.requests).toHaveLength(0);
    expect(await runs(source.id)).toHaveLength(0);
    expect(await h.prisma.publication.count()).toBe(0);
  });

  it('una fuente ACTIVE sin evidencia vuelve a PENDING_VERIFICATION y no sincroniza', async () => {
    const source = await registerPublic();
    await h.prisma.source.update({
      where: { id: source.id },
      data: { status: 'ACTIVE' },
    });
    const outcome = await executor.execute({ sourceId: source.id });
    expect(outcome).toMatchObject({ status: 'SKIPPED', reason: 'NO_EVIDENCE' });
    expect(
      (await h.prisma.source.findUniqueOrThrow({ where: { id: source.id } }))
        .status,
    ).toBe('PENDING_VERIFICATION');
    expect(server.requests).toHaveLength(0);
  });
});

describe('HU-030 Activar una fuente pública', () => {
  it('registra la base, la evidencia, la fecha y la identidad, pasa a ACTIVE y lo audita', async () => {
    const source = await registerPublic();
    const verifiedAt = new Date(h.clock.now().getTime() - 2 * DAY_MS);
    const activated = await s.registry.recordEvidence(adminId, source.id, {
      basis: 'TERMS_AND_ROBOTS',
      reference:
        'Términos de uso revisados el 22-11; robots.txt permite /products/',
      verifiedAt,
    });
    expect(activated.status).toBe('ACTIVE');
    expect(activated.evidence).toHaveLength(1);
    expect(activated.evidence[0]).toMatchObject({
      basis: 'TERMS_AND_ROBOTS',
      verifiedAt: verifiedAt.toISOString(),
      verifiedBy: { id: adminId },
    });
    expect(activated.evidenceExpiresAt).toBe(
      new Date(verifiedAt.getTime() + 90 * DAY_MS).toISOString(),
    );
    const events = await audit('source.activated');
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actorUserId: adminId });
    expect(events[0]?.metadata).toMatchObject({
      basis: 'TERMS_AND_ROBOTS',
      from: 'PENDING_VERIFICATION',
      to: 'ACTIVE',
    });
    // Now it syncs.
    const outcome = await executor.execute({ sourceId: source.id });
    expect(outcome.status).toBe('COMPLETED');
  });

  it('el permiso escrito activa sin consultar robots.txt', async () => {
    const source = await registerPublic();
    await activate(source.id, 'WRITTEN_PERMISSION');
    robotsTxt = 'User-agent: *\nDisallow: /\n';
    const outcome = await executor.execute({ sourceId: source.id });
    expect(outcome.status).toBe('COMPLETED');
    expect(server.requests.some((r) => r.url === '/robots.txt')).toBe(false);
  });

  it.each([
    [{ basis: 'OTRA', reference: 'x' }],
    [{ basis: 'WRITTEN_PERMISSION', reference: '  ' }],
  ])('rechaza una evidencia inválida %j', async (input) => {
    const source = await registerPublic();
    await expect(
      s.registry.recordEvidence(adminId, source.id, input as never),
    ).rejects.toBeInstanceOf(SourceRegistryError);
    expect(
      (await h.prisma.source.findUniqueOrThrow({ where: { id: source.id } }))
        .status,
    ).toBe('PENDING_VERIFICATION');
  });

  it('una fecha futura o una evidencia de términos de más de 90 días se rechazan', async () => {
    const source = await registerPublic();
    await expect(
      s.registry.recordEvidence(adminId, source.id, {
        basis: 'TERMS_AND_ROBOTS',
        reference: 'futura',
        verifiedAt: new Date(h.clock.now().getTime() + 3 * DAY_MS),
      }),
    ).rejects.toMatchObject({ code: 'EVIDENCE_IN_FUTURE' });
    await expect(
      s.registry.recordEvidence(adminId, source.id, {
        basis: 'TERMS_AND_ROBOTS',
        reference: 'vieja',
        verifiedAt: new Date(h.clock.now().getTime() - 91 * DAY_MS),
      }),
    ).rejects.toMatchObject({ code: 'EVIDENCE_TOO_OLD' });
  });

  it('solo las fuentes públicas necesitan evidencia', async () => {
    const source = await s.registry.register(adminId, {
      supplierId,
      name: 'Tienda',
      kind: 'SHOPIFY',
      domain: 'https://tienda.myshopify.com',
    });
    await expect(activate(source.id)).rejects.toMatchObject({
      code: 'NOT_PUBLIC_SOURCE',
    });
  });
});

describe('HU-030 robots.txt verificado en cada sincronización', () => {
  it('si ya no permite las rutas de productos, no se sincroniza, la fuente queda PAUSED con el motivo y se avisa al staff', async () => {
    const source = await registerPublic();
    await activate(source.id);
    robotsTxt = 'User-agent: *\nDisallow: /products/\n';
    const outcome = await executor.execute({ sourceId: source.id });
    expect(outcome).toMatchObject({
      status: 'SKIPPED',
      reason: 'ROBOTS_DISALLOWED',
    });
    const row = await h.prisma.source.findUniqueOrThrow({
      where: { id: source.id },
    });
    expect(row).toMatchObject({
      status: 'PAUSED',
      statusReason: 'ROBOTS_DISALLOWED',
    });
    expect(await runs(source.id)).toHaveLength(0);
    // The crawler never touched the products, only robots.txt.
    expect(server.requests.map((r) => r.url)).toEqual(['/robots.txt']);
    const events = await audit('source.robots_paused');
    expect(events).toHaveLength(1);
    expect(events[0]?.metadata).toMatchObject({
      from: 'ACTIVE',
      to: 'PAUSED',
      reason: 'ROBOTS_DISALLOWED',
      blockedPaths: ['/products/'],
    });
    expect(s.mailer.sent).toHaveLength(1);
    expect(s.mailer.sent[0]?.text).toContain('robots.txt');
  });

  it('se consulta en cada sincronización, no solo la primera, con el User-Agent honesto', async () => {
    const source = await registerPublic();
    await activate(source.id);
    expect((await executor.execute({ sourceId: source.id })).status).toBe(
      'COMPLETED',
    );
    h.clock.advanceMinutes(25 * 60);
    expect((await executor.execute({ sourceId: source.id })).status).toBe(
      'COMPLETED',
    );
    const robotsCalls = server.requests.filter((r) => r.url === '/robots.txt');
    expect(robotsCalls).toHaveLength(2);
    for (const request of server.requests) {
      expect(request.headers['user-agent']).toBe(
        'DentSupplyBot/1.0 (+http://localhost:3000/bot)',
      );
    }
    // The second time the site closes the door.
    robotsTxt = 'User-agent: DentSupplyBot\nDisallow: /\n';
    h.clock.advanceMinutes(25 * 60);
    expect(await executor.execute({ sourceId: source.id })).toMatchObject({
      status: 'SKIPPED',
      reason: 'ROBOTS_DISALLOWED',
    });
    expect(
      (await h.prisma.source.findUniqueOrThrow({ where: { id: source.id } }))
        .status,
    ).toBe('PAUSED');
  });

  it('un robots.txt que responde 5xx no permite rastrear: se reintenta como error transitorio', async () => {
    const source = await registerPublic();
    await activate(source.id);
    robotsStatus = 503;
    const outcome = await executor.execute({ sourceId: source.id });
    expect(outcome).toMatchObject({
      status: 'RETRY',
      failure: { code: 'ROBOTS_UNAVAILABLE', kind: 'TRANSIENT' },
    });
    // Nothing but robots.txt was requested; the failed run is on record.
    expect(server.requests.every((r) => r.url === '/robots.txt')).toBe(true);
    expect(await runs(source.id)).toMatchObject([{ status: 'FAILED' }]);
  });

  it('el Crawl-delay mayor a 1 segundo fija el ritmo del conector', async () => {
    const source = await registerPublic();
    await activate(source.id);
    robotsTxt = 'User-agent: *\nCrawl-delay: 5\nAllow: /\n';
    await executor.execute({ sourceId: source.id });
    expect(connector.contexts[0]).toMatchObject({
      crawlDelayMs: 5000,
      minRequestIntervalMs: 5000,
    });
  });
});

describe('HU-030 Reverificación periódica', () => {
  it('con evidencia de más de 90 días pasa a PENDING_VERIFICATION en la próxima sincronización', async () => {
    const source = await registerPublic();
    await activate(source.id);
    h.clock.advanceMinutes(91 * 24 * 60);
    const outcome = await executor.execute({ sourceId: source.id });
    expect(outcome).toMatchObject({
      status: 'SKIPPED',
      reason: 'EVIDENCE_EXPIRED',
    });
    expect(
      (await h.prisma.source.findUniqueOrThrow({ where: { id: source.id } }))
        .status,
    ).toBe('PENDING_VERIFICATION');
    expect(await audit('source.verification_expired')).toHaveLength(1);
    expect(server.requests).toHaveLength(0);
    expect(await runs(source.id)).toHaveLength(0);

    // Verified again: it syncs.
    await activate(source.id);
    expect((await executor.execute({ sourceId: source.id })).status).toBe(
      'COMPLETED',
    );
  });

  it('a los 89 días todavía sincroniza', async () => {
    const source = await registerPublic();
    await activate(source.id);
    h.clock.advanceMinutes(89 * 24 * 60);
    expect((await executor.execute({ sourceId: source.id })).status).toBe(
      'COMPLETED',
    );
  });

  it('el permiso escrito no vence', async () => {
    const source = await registerPublic();
    await activate(source.id, 'WRITTEN_PERMISSION');
    h.clock.advanceMinutes(400 * 24 * 60);
    expect((await executor.execute({ sourceId: source.id })).status).toBe(
      'COMPLETED',
    );
  });

  it('una fuente PAUSED con evidencia vencida queda pendiente de verificación al reanudar (HU-058)', async () => {
    const source = await registerPublic();
    await activate(source.id);
    await s.registry.pause(adminId, source.id, 'Revisión interna');
    h.clock.advanceMinutes(91 * 24 * 60);
    const resumed = await s.registry.resume(adminId, source.id, 'Listo');
    expect(resumed.status).toBe('PENDING_VERIFICATION');
  });
});

describe('HU-030 Pausar y reanudar', () => {
  it('una fuente pausada no sincroniza y al reanudarla se retoma, con motivo y auditoría', async () => {
    const source = await registerPublic();
    await activate(source.id);
    const paused = await s.registry.pause(
      adminId,
      source.id,
      'Cambio de dueño',
    );
    expect(paused).toMatchObject({
      status: 'PAUSED',
      statusReason: 'Cambio de dueño',
    });
    expect(await executor.execute({ sourceId: source.id })).toMatchObject({
      status: 'SKIPPED',
      reason: 'SOURCE_PAUSED',
    });
    expect(server.requests).toHaveLength(0);

    const resumed = await s.registry.resume(
      adminId,
      source.id,
      'Todo en orden',
    );
    expect(resumed).toMatchObject({ status: 'ACTIVE', statusReason: null });
    expect((await executor.execute({ sourceId: source.id })).status).toBe(
      'COMPLETED',
    );

    const pauseEvent = (await audit('source.paused'))[0];
    const resumeEvent = (await audit('source.resumed'))[0];
    expect(pauseEvent).toMatchObject({ actorUserId: adminId });
    expect(pauseEvent?.metadata).toMatchObject({
      from: 'ACTIVE',
      to: 'PAUSED',
      reason: 'Cambio de dueño',
    });
    expect(resumeEvent?.metadata).toMatchObject({
      from: 'PAUSED',
      to: 'ACTIVE',
      reason: 'Todo en orden',
    });
  });

  it.each(['', '  ', 'ab'])('el motivo %j es obligatorio', async (reason) => {
    const source = await registerPublic();
    await activate(source.id);
    await expect(
      s.registry.pause(adminId, source.id, reason),
    ).rejects.toMatchObject({ code: 'REASON_REQUIRED' });
    expect(
      (await h.prisma.source.findUniqueOrThrow({ where: { id: source.id } }))
        .status,
    ).toBe('ACTIVE');
  });

  it('solo se pausa una fuente activa y solo se reanuda una pausada', async () => {
    const source = await registerPublic();
    await expect(
      s.registry.pause(adminId, source.id, 'Todavía pendiente'),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await activate(source.id);
    await expect(
      s.registry.resume(adminId, source.id, 'Ya está activa'),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });
});

describe('HU-030 Dominio duplicado', () => {
  it('rechaza una segunda fuente PUBLIC del mismo dominio, sin importar mayúsculas, puerto o ruta', async () => {
    await registerPublic();
    for (const variant of [
      `https://${SITE}`,
      `https://${SITE.toUpperCase()}:8443/otra/ruta`,
      `https://${SITE}./`,
    ]) {
      await expect(registerPublic(variant)).rejects.toMatchObject({
        code: 'DOMAIN_ALREADY_REGISTERED',
      });
    }
    expect(await h.prisma.source.count({ where: { kind: 'PUBLIC' } })).toBe(1);
  });

  it('otro proveedor tampoco puede registrar el mismo dominio público', async () => {
    await registerPublic();
    const other = await h.prisma.supplier.create({
      data: { name: 'Otro', kind: 'EXTERNAL' },
    });
    await expect(
      s.registry.register(adminId, {
        supplierId: other.id,
        name: 'Copia',
        kind: 'PUBLIC',
        domain: `https://${SITE}`,
      }),
    ).rejects.toMatchObject({ code: 'DOMAIN_ALREADY_REGISTERED' });
  });

  it('sí permite una fuente PUBLIC y una integración privada para el mismo dominio', async () => {
    await registerPublic();
    const shopify = await s.registry.register(adminId, {
      supplierId,
      name: 'Tienda Shopify',
      kind: 'SHOPIFY',
      domain: `https://${SITE}`,
    });
    expect(shopify.domain).toBe(SITE);
    expect(await h.prisma.source.count()).toBe(2);
  });
});

describe('HU-030 Política de sincronización', () => {
  const policy = (kind: 'SHOPIFY' | 'WOOCOMMERCE' | 'PUBLIC') =>
    s.registry
      .register(adminId, {
        supplierId,
        name: kind,
        kind,
        domain: `https://${kind.toLowerCase()}.example.test`,
      })
      .then((x) => x.syncPolicy);

  it('guarda la política de cada tipo', async () => {
    expect(await policy('SHOPIFY')).toMatchObject({
      mode: 'PRIVATE',
      webhooks: true,
      fullReconciliationEveryHours: 24,
    });
    expect(await policy('WOOCOMMERCE')).toMatchObject({
      mode: 'PRIVATE',
      webhooks: false,
      incrementalEveryMinutes: 60,
      fullReconciliationEveryHours: 24,
    });
    expect(await policy('PUBLIC')).toMatchObject({
      mode: 'PUBLIC',
      minIntervalHours: 24,
      requestsPerSecond: 1,
    });
  });

  it('una integración privada recibe una reconciliación completa cada 24 horas', async () => {
    s.connectors.register('SHOPIFY', connector);
    const source = await s.registry.register(adminId, {
      supplierId,
      name: 'Tienda',
      kind: 'SHOPIFY',
      domain: 'https://tienda.myshopify.com',
    });
    expect(await s.scheduler.tick()).toEqual([source.id]);
    // Already requested: not asked again before it runs or 24 hours pass.
    expect(await s.scheduler.tick()).toEqual([]);
    await s.outbox.drain(async () => {});
    h.clock.advanceMinutes(23 * 60);
    expect(await s.scheduler.tick()).toEqual([]);
    h.clock.advanceMinutes(2 * 60);
    expect(await s.scheduler.tick()).toEqual([source.id]);
    const requests = await h.prisma.syncRequest.findMany({
      where: { sourceId: source.id },
    });
    expect(requests.every((r) => r.reason === 'SCHEDULED_RECONCILIATION')).toBe(
      true,
    );
    s.connectors.get('SHOPIFY');
  });

  it('no se programa una fuente pausada, suspendida, revocada ni sin conector', async () => {
    s.connectors.register('SHOPIFY', connector);
    const source = await s.registry.register(adminId, {
      supplierId,
      name: 'Tienda',
      kind: 'SHOPIFY',
      domain: 'https://tienda.myshopify.com',
    });
    await s.registry.pause(adminId, source.id, 'Pausa de prueba');
    expect(await s.scheduler.tick()).toEqual([]);
    await s.registry.resume(adminId, source.id, 'Fin de la pausa');
    for (const status of ['SUSPENDED', 'REVOKED'] as const) {
      await h.prisma.source.update({
        where: { id: source.id },
        data: { status },
      });
      expect(await s.scheduler.tick()).toEqual([]);
    }
    // A woocommerce source has no connector registered here.
    await s.registry.register(adminId, {
      supplierId,
      name: 'Woo',
      kind: 'WOOCOMMERCE',
      domain: 'https://woo.example.test',
    });
    expect(await s.scheduler.tick()).toEqual([]);
  });

  it('una fuente pública se programa como máximo una vez cada 24 horas', async () => {
    s.connectors.register('PUBLIC', connector);
    const source = await registerPublic();
    await activate(source.id, 'WRITTEN_PERMISSION');
    await executor.execute({ sourceId: source.id });
    h.clock.advanceMinutes(10 * 60);
    expect(await s.scheduler.tick()).toEqual([]);
    // Even asked directly, the second run of the day is refused.
    expect(await executor.execute({ sourceId: source.id })).toMatchObject({
      status: 'SKIPPED',
      reason: 'MIN_INTERVAL',
    });
    h.clock.advanceMinutes(15 * 60);
    expect(await s.scheduler.tick()).toEqual([source.id]);
    expect((await executor.execute({ sourceId: source.id })).status).toBe(
      'COMPLETED',
    );
    expect(await runs(source.id)).toHaveLength(2);
  });

  it('a lo sumo 1 solicitud por segundo: dos páginas de un sitio público salen separadas por 1 s o más', async () => {
    const source = await registerPublic();
    await activate(source.id, 'WRITTEN_PERMISSION');
    const stamps: number[] = [];
    server.setHandler((req, res) => {
      if (req.url === '/robots.txt') {
        res.writeHead(404);
        res.end();
        return;
      }
      stamps.push(Date.now());
      const page = new URL(req.url ?? '', 'http://x').searchParams.get('page');
      json(res, 200, {
        items: [{ id: `p${page}`, name: `Producto ${page}`, price: 1000 }],
        ...(page === '1' ? { next: 2 } : {}),
      });
    });
    try {
      const outcome = await executor.execute({ sourceId: source.id });
      expect(outcome.status).toBe('COMPLETED');
      expect(stamps).toHaveLength(2);
      expect(stamps[1]! - stamps[0]!).toBeGreaterThanOrEqual(990);
    } finally {
      server.setHandler((req, res) => {
        if (req.url === '/robots.txt') {
          res.writeHead(robotsStatus, { 'content-type': 'text/plain' });
          res.end(robotsTxt);
          return;
        }
        json(res, 200, {
          items: [{ id: 'p1', name: 'Resina Ejemplo Flow A2', price: 12990 }],
        });
      });
    }
  });
});
