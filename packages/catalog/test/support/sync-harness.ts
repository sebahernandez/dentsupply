import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createEgressClient,
  type EgressClient,
  type EgressRequest,
  HttpRobotsPolicy,
} from '@dentsupply/egress';
import {
  ConnectorRegistry,
  MappedFeed,
  RemapService,
  SourceRegistryService,
  StaffNotificationService,
  SyncExecutor,
  SyncRequestOutbox,
  SyncScheduler,
  classifyHttpStatus,
  defaultMapperRegistry,
  fileImportMapper,
  publicRequestIntervalMs,
  type ConnectorContext,
  type ConnectorMapper,
  type PublicationFeed,
  type RawFeed,
  type RawFeedStream,
  type RawRecord,
  type SourceInfo,
  type SubscriptionMailMessage,
  type SubscriptionMailer,
  type SyncConnector,
} from '../../src/index.js';
import { createHarness, type Harness } from './harness.js';

/** Collects the emails the staff would receive. */
export class RecordingMailer implements SubscriptionMailer {
  readonly sent: SubscriptionMailMessage[] = [];
  /** When set, every delivery fails with it. */
  failWith: Error | null = null;
  async send(message: SubscriptionMailMessage): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.sent.push(message);
  }
  to(address: string): SubscriptionMailMessage[] {
    return this.sent.filter((m) => m.to === address);
  }
}

export interface MockServer {
  origin: string;
  host: string;
  requests: {
    method: string;
    url: string;
    headers: IncomingMessage['headers'];
  }[];
  setHandler(handler: MockHandler): void;
  close(): Promise<void>;
}
export type MockHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  count: number,
) => void;

/** A plain HTTP server on 127.0.0.1 (reached through the test-only allowlist). */
export async function startMockServer(
  handler: MockHandler,
): Promise<MockServer> {
  let current = handler;
  const requests: MockServer['requests'] = [];
  const sockets = new Set<import('node:net').Socket>();
  const server: Server = createServer((req, res) => {
    requests.push({
      method: req.method ?? '',
      url: req.url ?? '',
      headers: req.headers,
    });
    current(req, res, requests.length);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    host: `127.0.0.1:${port}`,
    requests,
    setHandler: (next) => {
      current = next;
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

export const json = (
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};

/** The fictitious public domain every test source uses. */
export const SITE = 'tienda.example.test';

/**
 * The REAL egress client (SSRF guard, timeouts, rate limiter, user agent),
 * with the test-only allowlist pointing at the mock server, and requests to
 * `https://<SITE>/...` rewritten to the mock server's http origin.
 */
export function realEgressTo(
  server: MockServer,
  options: { headersTimeoutMs?: number } = {},
): EgressClient {
  const inner = createEgressClient({
    userAgent: 'DentSupplyBot/1.0 (+http://localhost:3000/bot)',
    env: { NODE_ENV: 'test', EGRESS_TEST_ALLOW_HOSTS: server.host },
    ...(options.headersTimeoutMs
      ? { headersTimeoutMs: options.headersTimeoutMs }
      : {}),
  });
  return {
    request: (req: EgressRequest) =>
      inner.request({
        ...req,
        url: req.url.replace(`https://${SITE}`, server.origin),
      }),
  };
}

/** A test mapper: `{ id, name, price, stock }` -> FeedItem (version configurable). */
export function storeMapper(
  kind: ConnectorMapper['kind'],
  version: string,
  priceFactor = 1,
): ConnectorMapper {
  return {
    kind,
    version,
    resources: ['products', 'inventory'],
    map(payload) {
      const p = payload as Record<string, never>;
      if ((p as Record<string, unknown>).broken === true) {
        throw new Error('mapper bug');
      }
      return {
        externalId: String(p.id),
        sku: null,
        url: `https://${SITE}/p/${String(p.id)}`,
        title: String(p.name),
        brand: 'Marca Ejemplo A',
        price: p.price === undefined ? null : Number(p.price) * priceFactor,
        currency: 'CLP',
        taxStatus: 'INCLUDED',
        stock: (p.stock ?? null) as number | null,
        shipping: null,
        raw: payload,
      };
    },
  };
}

/**
 * Connector that GETs `https://<SITE>/products?page=n` through the egress
 * client: `{ items: [...], next?: n }` per page. HTTP failures become
 * classified SyncErrors, exactly as the real connectors will do.
 */
export class TestStoreConnector implements SyncConnector {
  contexts: ConnectorContext[] = [];
  constructor(
    private readonly client: EgressClient,
    private readonly mapper: ConnectorMapper,
    private readonly options: { secret?: string; apiVersion?: string } = {},
  ) {}

  createFeed(_source: SourceInfo, context: ConnectorContext): PublicationFeed {
    this.contexts.push(context);
    return new MappedFeed(this.rawFeed(context), this.mapper);
  }

  private rawFeed(context: ConnectorContext): RawFeed {
    const { client, options } = this;
    return {
      async open(): Promise<RawFeedStream> {
        let unreadablePages = 0;
        const pages: RawRecord[][] = [];
        let page: number | undefined = 1;
        while (page !== undefined) {
          const url = `https://${SITE}/products?page=${page}`;
          const res = await client.request({
            url,
            minIntervalMs: context.minRequestIntervalMs,
            headers: options.secret
              ? { authorization: `Bearer ${options.secret}` }
              : {},
          });
          const failure = classifyHttpStatus(res.status, res.retryAfterMs);
          if (failure) {
            // A later page that cannot be read leaves the run PARTIAL; the
            // first one fails the whole run.
            if (page === 1) throw failure;
            unreadablePages += 1;
            break;
          }
          const body = JSON.parse(res.text()) as {
            items: unknown[];
            next?: number;
          };
          pages.push(
            body.items.map((payload) => ({
              payload: payload as RawRecord['payload'],
              endpoint: url,
              apiVersion: options.apiVersion ?? null,
              fetchedAt: new Date(),
            })),
          );
          page = body.next;
        }
        return {
          complete: unreadablePages === 0,
          async *batches() {
            for (const records of pages) yield records;
          },
          report: () => ({ itemErrors: [], unreadablePages }),
        };
      },
    };
  }
}

export interface SyncHarness {
  h: Harness;
  mailer: RecordingMailer;
  registry: SourceRegistryService;
  notifier: StaffNotificationService;
  connectors: ConnectorRegistry;
  executor: SyncExecutor;
  outbox: SyncRequestOutbox;
  scheduler: SyncScheduler;
  remap: RemapService;
  /** Builds an executor with its own robots policy / connectors. */
  executorWith(options: {
    robots?: HttpRobotsPolicy;
    connectors?: ConnectorRegistry;
  }): SyncExecutor;
}

/** Everything of the 7b orchestration wired to the catalog test database. */
export function createSyncHarness(): SyncHarness {
  const h = createHarness();
  const mailer = new RecordingMailer();
  const registry = new SourceRegistryService({
    prisma: h.prisma,
    store: h.store,
    clock: h.clock,
  });
  const notifier = new StaffNotificationService({
    prisma: h.prisma,
    store: h.store,
    mailer,
    audit: new (class {
      record = async () => {};
    })(),
    clock: h.clock,
  });
  const connectors = new ConnectorRegistry();
  const outbox = new SyncRequestOutbox(h.prisma);
  const build = (options: {
    robots?: HttpRobotsPolicy;
    connectors?: ConnectorRegistry;
  }) =>
    new SyncExecutor({
      prisma: h.prisma,
      store: h.store,
      ingestion: h.ingestion,
      registry,
      notifier,
      connectors: options.connectors ?? connectors,
      ...(options.robots ? { robots: options.robots } : {}),
      audit: { record: async () => {} },
      clock: h.clock,
    });
  return {
    h,
    mailer,
    registry,
    notifier,
    connectors,
    executor: build({}),
    executorWith: build,
    outbox,
    scheduler: new SyncScheduler({
      prisma: h.prisma,
      queue: outbox,
      kinds: () => connectors.kinds(),
      clock: h.clock,
    }),
    remap: new RemapService({
      store: h.store,
      mappers: defaultMapperRegistry(),
      clock: h.clock,
    }),
  };
}

export { fileImportMapper, publicRequestIntervalMs };

/** A staff account holding PLATFORM_ADMIN. */
export async function createAdmin(
  h: Harness,
  name: string,
  email?: string,
): Promise<{ id: string; email: string }> {
  const user = await h.prisma.user.create({
    data: {
      name,
      email: email ?? `${name.toLowerCase().replace(/\W+/g, '.')}@example.test`,
      emailVerified: true,
    },
  });
  await h.prisma.platformRoleAssignment.create({
    data: { userId: user.id, role: 'PLATFORM_ADMIN' },
  });
  return { id: user.id, email: user.email };
}
