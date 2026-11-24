import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ConnectorRegistry,
  MAX_SYNC_ATTEMPTS,
  backoffDelayMs,
  type ExecutionOutcome,
  type SyncExecutor,
} from '../src/index.js';
import { resetDatabase } from './support/harness.js';
import {
  TestStoreConnector,
  createAdmin,
  createSyncHarness,
  json,
  realEgressTo,
  startMockServer,
  storeMapper,
  type MockHandler,
  type MockServer,
  type SyncHarness,
} from './support/sync-harness.js';

const s: SyncHarness = createSyncHarness();
const { h } = s;
let server: MockServer;
let adminEmail: string;
let supplierId: string;
let sourceId: string;
let executor: SyncExecutor;
const SECRET = 'tok_SECRET_123';

const products = (n: number, extra: Record<string, unknown> = {}) => ({
  items: Array.from({ length: n }, (_, i) => ({
    id: `p${i + 1}`,
    name: `Resina Ejemplo ${i + 1} jeringa 4 g`,
    price: 10000 + i,
    stock: 5,
    ...extra,
  })),
});
const ok: MockHandler = (_req, res) => json(res, 200, products(3));

beforeAll(async () => {
  server = await startMockServer(ok);
});
afterAll(async () => {
  await server.close();
  await h.close();
});

async function makeSource(
  kind: 'SHOPIFY' | 'PUBLIC' = 'SHOPIFY',
): Promise<string> {
  const source = await s.registry.register(
    (await h.prisma.user.findFirstOrThrow()).id,
    {
      supplierId,
      name: `Fuente ${kind}`,
      kind,
      domain: `https://${kind.toLowerCase()}.example.test`,
    },
  );
  if (kind === 'SHOPIFY') {
    await h.prisma.sourceCredential.create({
      data: { sourceId: source.id, ciphertext: 'ciphertext-secreto' },
    });
  } else {
    await s.registry.recordEvidence(
      (await h.prisma.user.findFirstOrThrow()).id,
      source.id,
      { basis: 'WRITTEN_PERMISSION', reference: 'Carta firmada' },
    );
  }
  return source.id;
}

function wire(options: { headersTimeoutMs?: number } = {}, kind = 'SHOPIFY') {
  const connector = new TestStoreConnector(
    realEgressTo(server, options),
    storeMapper(kind as 'SHOPIFY', 'store@1'),
    { secret: SECRET, apiVersion: '2026-10' },
  );
  executor = s.executorWith({
    connectors: new ConnectorRegistry().register(kind as 'SHOPIFY', connector),
  });
  return connector;
}

beforeEach(async () => {
  await resetDatabase(h.prisma);
  h.clock.set(new Date().toISOString());
  server.setHandler(ok);
  server.requests.length = 0;
  s.mailer.sent.length = 0;
  adminEmail = (await createAdmin(h, 'Admin Uno')).email;
  supplierId = (
    await h.prisma.supplier.create({
      data: { name: 'Proveedor Ejemplo', kind: 'ASSOCIATE' },
    })
  ).id;
  wire();
  sourceId = await makeSource();
});

/** One successful run so the source has publications to protect. */
const seedPublications = async () => {
  const outcome = await executor.execute({ sourceId });
  expect(outcome.status).toBe('COMPLETED');
  h.clock.advanceMinutes(60);
};
const runs = () =>
  h.prisma.syncRun.findMany({
    where: { sourceId },
    orderBy: { startedAt: 'asc' },
  });
const statuses = async () =>
  (await h.prisma.publication.findMany({ where: { sourceId } })).map(
    (p) => p.status,
  );

/** Replays what BullMQ does: attempt 1..n until the executor stops asking. */
async function attemptsUntilDone(): Promise<ExecutionOutcome[]> {
  const outcomes: ExecutionOutcome[] = [];
  for (let attempt = 1; attempt <= MAX_SYNC_ATTEMPTS; attempt += 1) {
    const outcome = await executor.execute({
      sourceId,
      attempt,
      maxAttempts: MAX_SYNC_ATTEMPTS,
    });
    outcomes.push(outcome);
    if (outcome.status !== 'RETRY') break;
    h.clock.advanceMinutes(1);
  }
  return outcomes;
}

describe('HU-036 Error transitorio', () => {
  const behaviours: [string, MockHandler, string][] = [
    ['una respuesta 5xx', (_q, res) => json(res, 503, {}), 'HTTP_503'],
    [
      'un error de red (conexión cortada)',
      (req) => req.socket.destroy(),
      'EGRESS_NETWORK',
    ],
    ['un timeout', () => {}, 'EGRESS_TIMEOUT'],
  ];

  it.each(behaviours)(
    'se reintenta con %s hasta 5 intentos en total y luego queda FAILED',
    async (_name, handler, code) => {
      wire({ headersTimeoutMs: 150 });
      await seedPublications();
      server.setHandler(handler);
      const outcomes = await attemptsUntilDone();
      expect(outcomes.map((o) => o.status)).toEqual([
        'RETRY',
        'RETRY',
        'RETRY',
        'RETRY',
        'FAILED',
      ]);
      for (const outcome of outcomes) {
        expect(outcome).toMatchObject({ failure: { code, kind: 'TRANSIENT' } });
      }
      const failed = (await runs()).filter((r) => r.status === 'FAILED');
      expect(failed.map((r) => r.attempt)).toEqual([1, 2, 3, 4, 5]);
      expect(failed.every((r) => r.failureKind === 'TRANSIENT')).toBe(true);
    },
  );

  it('la espera es exponencial con variación aleatoria', () => {
    const failure = { retryAfterMs: null };
    for (const [attempt, base] of [
      [1, 30_000],
      [2, 60_000],
      [3, 120_000],
      [4, 240_000],
    ] as const) {
      expect(backoffDelayMs(attempt, failure, () => 0)).toBe(base / 2);
      expect(backoffDelayMs(attempt, failure, () => 1)).toBe(base);
      expect(backoffDelayMs(attempt, failure, () => 0.5)).toBe(base * 0.75);
    }
  });
});

describe('HU-036 Límite de solicitudes', () => {
  it('un 429 espera lo que indica Retry-After antes de reintentar, sin superar los 5 intentos', async () => {
    await seedPublications();
    server.setHandler((_req, res) =>
      json(res, 429, {}, { 'retry-after': '120' }),
    );
    const first = await executor.execute({ sourceId, attempt: 1 });
    expect(first).toMatchObject({
      status: 'RETRY',
      failure: { code: 'HTTP_429', kind: 'TRANSIENT', retryAfterMs: 120_000 },
    });
    if (first.status !== 'RETRY') throw new Error('unreachable');
    // Never earlier than what the server asked (random spread only adds).
    for (const random of [0, 0.5, 1]) {
      expect(
        backoffDelayMs(1, first.failure, () => random),
      ).toBeGreaterThanOrEqual(120_000);
    }
    const rest = await attemptsUntilDone();
    expect(rest).toHaveLength(MAX_SYNC_ATTEMPTS);
    expect(rest.at(-1)?.status).toBe('FAILED');
    expect(rest.filter((o) => o.status === 'RETRY')).toHaveLength(4);
  });
});

describe('HU-036 Error permanente', () => {
  it.each([
    [401, 'HTTP_401'],
    [403, 'HTTP_403'],
    [404, 'HTTP_404'],
  ])(
    'un %i de una integración privada no se reintenta y deja la fuente REVOKED con sus publicaciones NOT_CURRENT',
    async (status, code) => {
      await seedPublications();
      server.setHandler((_req, res) => json(res, status, {}));
      const outcome = await executor.execute({ sourceId, attempt: 1 });
      expect(outcome).toMatchObject({
        status: 'FAILED',
        exhausted: false,
        sourceStatus: 'REVOKED',
        failure: { code, kind: 'PERMANENT' },
      });
      const source = await h.prisma.source.findUniqueOrThrow({
        where: { id: sourceId },
        include: { credential: true },
      });
      expect(source.status).toBe('REVOKED');
      expect(source.credential).toBeNull();
      expect(new Set(await statuses())).toEqual(new Set(['NOT_CURRENT']));
      // One attempt only; the queue is told to stop.
      expect((await runs()).filter((r) => r.status === 'FAILED')).toHaveLength(
        1,
      );
      expect(
        (
          await h.prisma.auditEvent.findMany({
            where: { action: 'source.revoked' },
          })
        ).length,
      ).toBe(1);
      expect(s.mailer.to(adminEmail)).toHaveLength(1);
      expect(s.mailer.sent[0]?.text).toContain('revocada');
    },
  );

  it('una fuente pública cuyo sitio retira el acceso (403) queda PAUSED', async () => {
    wire({}, 'PUBLIC');
    const publicId = await makeSource('PUBLIC');
    server.setHandler((_req, res) => json(res, 403, {}));
    const outcome = await executor.execute({ sourceId: publicId, attempt: 1 });
    expect(outcome).toMatchObject({ status: 'FAILED', sourceStatus: 'PAUSED' });
    expect(
      (await h.prisma.source.findUniqueOrThrow({ where: { id: publicId } }))
        .status,
    ).toBe('PAUSED');
    expect(s.mailer.sent).toHaveLength(1);
  });

  it('un 400 es permanente pero no cambia el estado de la fuente', async () => {
    server.setHandler((_req, res) => json(res, 400, {}));
    const outcome = await executor.execute({ sourceId, attempt: 1 });
    expect(outcome).toMatchObject({
      status: 'FAILED',
      sourceStatus: null,
      failure: { code: 'HTTP_400', kind: 'PERMANENT' },
    });
    expect(
      (await h.prisma.source.findUniqueOrThrow({ where: { id: sourceId } }))
        .status,
    ).toBe('ACTIVE');
  });
});

describe('HU-036 Reintentos agotados', () => {
  it('queda FAILED, ninguna publicación se marca como desaparecida y se avisa al staff una sola vez', async () => {
    await seedPublications();
    expect(await statuses()).toEqual(['ACTIVE', 'ACTIVE', 'ACTIVE']);
    server.setHandler((_req, res) => json(res, 502, {}));
    const outcomes = await attemptsUntilDone();
    expect(outcomes.at(-1)).toMatchObject({
      status: 'FAILED',
      exhausted: true,
      sourceStatus: null,
    });
    expect(await statuses()).toEqual(['ACTIVE', 'ACTIVE', 'ACTIVE']);
    expect((await runs()).at(-1)).toMatchObject({
      status: 'FAILED',
      attempt: 5,
    });
    expect(s.mailer.sent).toHaveLength(1);
    expect(s.mailer.sent[0]?.to).toBe(adminEmail);
    expect(s.mailer.sent[0]?.text).toContain('5 intentos');
  });
});

describe('HU-036 Error en un solo ítem', () => {
  it('un ítem que el mapeador no puede leer se registra con su código y la ejecución continúa', async () => {
    wire();
    await seedPublications();
    server.setHandler((_req, res) =>
      json(res, 200, {
        items: [
          {
            id: 'p1',
            name: 'Resina Ejemplo 1 jeringa 4 g',
            price: 10000,
            stock: 5,
          },
          { id: 'roto', broken: true, name: 'Roto' },
          {
            id: 'p3',
            name: 'Resina Ejemplo 3 jeringa 4 g',
            price: 10002,
            stock: 5,
          },
        ],
      }),
    );
    const outcome = await executor.execute({ sourceId });
    expect(outcome.status).toBe('COMPLETED');
    const run = (await runs()).at(-1)!;
    expect(run).toMatchObject({
      status: 'COMPLETED',
      errors: 1,
      errorCodes: { MAPPING_FAILED: 1 },
    });
    // p2 is absent from this feed, but an item failed: nothing is declared missing.
    expect(await statuses()).toEqual(
      expect.not.arrayContaining(['MISSING_AT_SOURCE']),
    );
    // The processed items were saved.
    expect(run.unchanged).toBe(2);
  });

  it('un ítem que la base rechaza se aísla y el resto del lote se guarda', async () => {
    server.setHandler((_req, res) =>
      json(res, 200, {
        items: [
          { id: 'a', name: 'Resina A jeringa 4 g', price: 1000 },
          { id: 'b', name: 'Resina \u0000 mala', price: 1000 },
          { id: 'c', name: 'Resina C jeringa 4 g', price: 1000 },
        ],
      }),
    );
    expect((await executor.execute({ sourceId })).status).toBe('COMPLETED');
    expect(
      (await h.prisma.publication.findMany({ where: { sourceId } }))
        .map((p) => p.externalId)
        .sort(),
    ).toEqual(['a', 'c']);
    expect((await runs())[0]).toMatchObject({
      errors: 1,
      errorCodes: { ITEM_PROCESSING_FAILED: 1 },
    });
  });

  it('si no se pudo leer una página completa la ejecución queda PARTIAL y nada se marca como desaparecido', async () => {
    await seedPublications();
    server.setHandler((req, res) => {
      const page = new URL(req.url ?? '', 'http://x').searchParams.get('page');
      if (page === '2') return json(res, 500, {});
      json(res, 200, { ...products(1), next: 2 });
    });
    const outcome = await executor.execute({ sourceId });
    expect(outcome.status).toBe('PARTIAL');
    expect((await runs()).at(-1)).toMatchObject({
      status: 'PARTIAL',
      complete: false,
      missing: 0,
    });
    expect(await statuses()).toEqual(['ACTIVE', 'ACTIVE', 'ACTIVE']);
  });
});

describe('HU-036 Registro de cada ejecución', () => {
  it('registra estado, duración, intentos, conteos y códigos de error', async () => {
    server.setHandler((_req, res) => {
      // The sync takes one (fake) minute.
      h.clock.advanceMinutes(1);
      json(res, 200, {
        items: [
          { id: 'a', name: 'Resina A jeringa 4 g', price: 1000 },
          { id: 'b', name: 'Resina B jeringa 4 g', price: 1000 },
          { id: 'c', name: null, price: 1000 },
          { id: 'roto', broken: true },
        ],
      });
    });
    await executor.execute({ sourceId });
    const run = (await runs())[0]!;
    expect(run).toMatchObject({
      status: 'COMPLETED',
      attempt: 1,
      durationMs: 60_000,
      created: 4,
      updated: 0,
      unchanged: 0,
      errors: 1,
      errorCodes: { MAPPING_FAILED: 1 },
      errorCode: null,
    });
    // `invalid` counts the publications stored invalid (the unreadable one too).
    expect(run.invalid).toBeGreaterThanOrEqual(1);
    expect(run.finishedAt).not.toBeNull();
    // Second run: nothing changed.
    h.clock.advanceMinutes(60);
    await executor.execute({ sourceId });
    expect((await runs())[1]).toMatchObject({ created: 0, unchanged: 4 });
  });

  it('no registra credenciales, tokens ni contenido de las publicaciones', async () => {
    await seedPublications();
    server.setHandler((_req, res) => json(res, 503, {}));
    await attemptsUntilDone();
    const everything = JSON.stringify({
      runs: await h.prisma.syncRun.findMany(),
      audit: await h.prisma.auditEvent.findMany(),
      staff: await h.prisma.staffNotification.findMany(),
      mails: s.mailer.sent,
    });
    expect(everything).not.toContain(SECRET);
    expect(everything).not.toContain('ciphertext-secreto');
    expect(everything).not.toContain('Resina Ejemplo');
    // The secret did travel to the store (as the connector's credential).
    expect(
      server.requests.some(
        (r) => r.headers.authorization === `Bearer ${SECRET}`,
      ),
    ).toBe(true);
  });
});

describe('HU-036 Sin ejecuciones superpuestas', () => {
  it('la segunda sincronización de una integración espera a la primera: nunca corren dos a la vez', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    server.setHandler((_req, res) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      setTimeout(() => {
        inFlight -= 1;
        json(res, 200, products(3));
      }, 300);
    });
    const [first, second] = await Promise.all([
      executor.execute({ sourceId }),
      executor.execute({ sourceId }),
    ]);
    expect([first.status, second.status]).toEqual(['COMPLETED', 'COMPLETED']);
    expect(maxInFlight).toBe(1);
    expect(await runs()).toHaveLength(2);
    // The second one saw what the first one stored.
    expect((await runs()).map((r) => r.created).sort((a, b) => a - b)).toEqual([
      0, 3,
    ]);
  });

  it('en una fuente pública la segunda se omite con el motivo registrado', async () => {
    wire({}, 'PUBLIC');
    const publicId = await makeSource('PUBLIC');
    server.setHandler((req, res) => {
      setTimeout(() => json(res, 200, products(2)), 200);
      void req;
    });
    const [first, second] = await Promise.all([
      executor.execute({ sourceId: publicId }),
      executor.execute({ sourceId: publicId }),
    ]);
    expect([first.status, second.status].sort()).toEqual([
      'COMPLETED',
      'SKIPPED',
    ]);
    const skipped = [first, second].find((o) => o.status === 'SKIPPED');
    expect(skipped).toMatchObject({ reason: 'MIN_INTERVAL' });
    expect(
      await h.prisma.syncRun.count({ where: { sourceId: publicId } }),
    ).toBe(1);
    const events = await h.prisma.auditEvent.findMany({
      where: { action: 'catalog.sync_run.skipped' },
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.metadata).toMatchObject({ reason: 'MIN_INTERVAL' });
  });
});

describe('HU-036 Aviso al staff', () => {
  const failTerminally = async () => {
    server.setHandler((_req, res) => json(res, 500, {}));
    await attemptsUntilDone();
  };

  it('envía un correo solo a los PLATFORM_ADMIN verificados, con la fuente, el motivo y el código de referencia', async () => {
    const second = await createAdmin(h, 'Admin Dos');
    await h.prisma.user.create({
      data: {
        name: 'Sin verificar',
        email: 'nv@example.test',
        emailVerified: false,
      },
    });
    const noVerified = await h.prisma.user.findUniqueOrThrow({
      where: { email: 'nv@example.test' },
    });
    await h.prisma.platformRoleAssignment.create({
      data: { userId: noVerified.id, role: 'PLATFORM_ADMIN' },
    });
    const reviewer = await h.prisma.user.create({
      data: { name: 'Revisor', email: 'rev@example.test', emailVerified: true },
    });
    await h.prisma.platformRoleAssignment.create({
      data: { userId: reviewer.id, role: 'CATALOG_REVIEWER' },
    });
    await failTerminally();
    expect(s.mailer.sent.map((m) => m.to).sort()).toEqual(
      [adminEmail, second.email].sort(),
    );
    const mail = s.mailer.sent[0]!;
    expect(mail.subject).toContain('Fuente SHOPIFY');
    const reference = /DS-[0-9A-F]{8}/.exec(mail.text)?.[0];
    expect(reference).toBeDefined();
    expect(mail.text).toContain('Fuente SHOPIFY');
    expect(mail.text).toContain(reference!);
    expect(mail.html).toContain(reference!);
    const stored = await h.prisma.staffNotification.findMany();
    expect(stored).toMatchObject([
      { reason: 'RETRIES_EXHAUSTED', referenceCode: reference, recipients: 2 },
    ]);
  });

  it('como máximo un aviso por fuente y motivo cada 24 horas', async () => {
    await failTerminally();
    expect(s.mailer.sent).toHaveLength(1);
    h.clock.advanceMinutes(23 * 60);
    await failTerminally();
    expect(s.mailer.sent).toHaveLength(1);
    h.clock.advanceMinutes(2 * 60);
    await failTerminally();
    expect(s.mailer.sent).toHaveLength(2);
    // Another reason on the same source is a different notification.
    await s.notifier.notify({ sourceId, reason: 'SOURCE_REVOKED' });
    expect(s.mailer.sent).toHaveLength(3);
  });

  it('dos avisos simultáneos del mismo evento envían un solo correo', async () => {
    const results = await Promise.all([
      s.notifier.notify({ sourceId, reason: 'ROBOTS_DISALLOWED' }),
      s.notifier.notify({ sourceId, reason: 'ROBOTS_DISALLOWED' }),
      s.notifier.notify({ sourceId, reason: 'ROBOTS_DISALLOWED' }),
    ]);
    expect(results.filter((r) => r.sent)).toHaveLength(1);
    expect(results.filter((r) => r.deduplicated)).toHaveLength(2);
    expect(s.mailer.sent).toHaveLength(1);
  });

  it('si el correo no se pudo entregar, el aviso no cuenta y se reintenta con el próximo evento', async () => {
    s.mailer.failWith = new Error('SMTP caído');
    expect(
      await s.notifier.notify({ sourceId, reason: 'SOURCE_REVOKED' }),
    ).toMatchObject({ sent: false, deduplicated: false });
    expect(await h.prisma.staffNotification.count()).toBe(0);
    s.mailer.failWith = null;
    expect(
      await s.notifier.notify({ sourceId, reason: 'SOURCE_REVOKED' }),
    ).toMatchObject({ sent: true });
  });
});
