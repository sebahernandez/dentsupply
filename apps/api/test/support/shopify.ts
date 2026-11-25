import { Writable } from 'node:stream';
import { expect } from 'vitest';
import pino from 'pino';
import {
  ConnectorRegistry,
  IngestionService,
  MatchingService,
  PrismaAuditLog,
  PrismaCatalogStore,
  SourceRegistryService,
  StaffNotificationService,
  SyncExecutor,
  SyncRequestOutbox,
  SyncScheduler,
  type ExecutionOutcome,
} from '@dentsupply/catalog';
import {
  ShopifyConnector,
  ShopifyCredentialService,
  ShopifyRefreshOutbox,
  ShopifyRefreshService,
  type GraphqlClientOptions,
  type RefreshSkipped,
} from '@dentsupply/integrations';
import { createLoggerOptions } from '@dentsupply/logger';
import { type TestApp } from './app.js';
import type { Actor } from './clinics.js';
import type { EgressClient } from '@dentsupply/egress';
import type { MockShopify } from './mock-shopify.js';

export const CLIENT_ID = 'app-client-id-alfa';
export const CLIENT_SECRET = 'app-client-secret-alfa-0123456789';

/** Registers the supplier's custom Shopify app as the PLATFORM_ADMIN would. */
export async function registerShopifyApp(
  admin: Actor,
  supplierId: string,
  app: { clientId?: string; clientSecret?: string } = {},
): Promise<void> {
  await admin
    .req('put', `/platform/suppliers/${supplierId}/shopify-app`, {
      clientId: app.clientId ?? CLIENT_ID,
      clientSecret: app.clientSecret ?? CLIENT_SECRET,
    })
    .expect(200);
}

/** Starts the connect flow and returns what Shopify would send back. */
export async function startConnect(
  actor: Actor,
  mock: MockShopify,
  supplierId: string,
  shop: string,
) {
  const res = await actor
    .req('post', `/suppliers/${supplierId}/integrations/shopify/connect`, {
      shop,
    })
    .expect(200);
  const authorizationUrl = res.body.authorizationUrl as string;
  return {
    authorizationUrl,
    state: new URL(authorizationUrl).searchParams.get('state') as string,
    callbackQuery: () => mock.authorize(shop, authorizationUrl),
  };
}

/** GET /integrations/shopify/callback with a query; returns the response. */
export function callback(actor: Actor, query: Record<string, string>) {
  const qs = new URLSearchParams(query).toString();
  return actor.req('get', `/integrations/shopify/callback?${qs}`);
}

/** Full happy path: connect, approve, callback. Returns the new source id. */
export async function connectShop(
  t: TestApp,
  actor: Actor,
  mock: MockShopify,
  supplierId: string,
  shop: string,
): Promise<{ sourceId: string; location: string }> {
  const started = await startConnect(actor, mock, supplierId, shop);
  const res = await callback(actor, started.callbackQuery()).expect(302);
  const location = res.headers.location as string;
  expect(new URL(location).searchParams.get('shopify')).toBe('connected');
  const source = await t.prisma.source.findFirstOrThrow({
    where: { supplierId, kind: 'SHOPIFY', domain: shop },
  });
  return { sourceId: source.id, location };
}

/** What a logger writes, to prove secrets never reach the logs. */
export function captureLogs(): {
  logger: pino.Logger;
  stream: Writable;
  text: () => string;
} {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      chunks.push(chunk.toString());
      cb();
    },
  });
  const logger = pino(
    { ...createLoggerOptions({ service: 'test', level: 'debug' }) },
    stream,
  );
  return { logger, stream, text: () => chunks.join('') };
}

export interface SyncRig {
  executor: SyncExecutor;
  connector: ShopifyConnector;
  credentials: ShopifyCredentialService;
  refresh: ShopifyRefreshService;
  refreshOutbox: ShopifyRefreshOutbox;
  syncOutbox: SyncRequestOutbox;
  scheduler: SyncScheduler;
  matching: MatchingService;
  logs: ReturnType<typeof captureLogs>;
  sleeps: number[];
  run(sourceId: string, attempt?: number): Promise<ExecutionOutcome>;
  /** Executes every queued product refresh, like the worker would. */
  drainRefreshes(): Promise<(ExecutionOutcome | RefreshSkipped)[]>;
}

/**
 * The worker's side of the integration, wired to the test database and to the
 * SAME egress client and credential service the API uses.
 */
export function createSyncRig(
  t: TestApp,
  egress: EgressClient,
  graphql: GraphqlClientOptions = {},
): SyncRig {
  const { prisma } = t;
  const logs = captureLogs();
  const sleeps: number[] = [];
  const store = new PrismaCatalogStore(prisma);
  const audit = new PrismaAuditLog(prisma);
  const credentials = t.app.get(ShopifyCredentialService);
  const connector = new ShopifyConnector({
    credentials,
    egress,
    graphql: {
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      ...graphql,
    },
  });
  const connectors = new ConnectorRegistry().register('SHOPIFY', connector);
  const registry = new SourceRegistryService({ prisma, store, clock: t.clock });
  const executor = new SyncExecutor({
    prisma,
    store,
    ingestion: new IngestionService({
      store,
      audit,
      clock: t.clock,
      logger: logs.logger,
    }),
    registry,
    notifier: new StaffNotificationService({
      prisma,
      store,
      mailer: t.mailer,
      audit,
      clock: t.clock,
    }),
    connectors,
    audit,
    clock: t.clock,
    logger: logs.logger,
  });
  const refresh = new ShopifyRefreshService({
    prisma,
    store,
    executor,
    connector,
  });
  const refreshOutbox = new ShopifyRefreshOutbox(prisma);
  const syncOutbox = new SyncRequestOutbox(prisma);
  return {
    executor,
    connector,
    credentials,
    refresh,
    refreshOutbox,
    syncOutbox,
    scheduler: new SyncScheduler({
      prisma,
      queue: syncOutbox,
      kinds: () => connectors.kinds(),
      clock: t.clock,
    }),
    matching: new MatchingService({ prisma, audit, logger: logs.logger }),
    logs,
    sleeps,
    run: (sourceId, attempt = 1) =>
      executor.execute({ sourceId, attempt, maxAttempts: 5 }),
    async drainRefreshes() {
      const outcomes: (ExecutionOutcome | RefreshSkipped)[] = [];
      const ids: string[] = [];
      await refreshOutbox.drain(async (request) => {
        ids.push(request.id);
      });
      for (const id of ids) {
        outcomes.push(
          await refresh.refresh(id, { attempt: 1, maxAttempts: 5 }),
        );
      }
      return outcomes;
    },
  };
}

/** A small fictitious catalog in CLP (zero-decimal currency). */
export function sampleProducts(): import('./mock-shopify.js').MockProduct[] {
  return [
    {
      id: 'gid://shopify/Product/1',
      title: 'Resina Compuesta Flow',
      handle: 'resina-compuesta-flow',
      vendor: 'Marca Ejemplo A',
      variants: [
        {
          id: 'gid://shopify/ProductVariant/11',
          title: 'A2',
          sku: 'RES-A2',
          barcode: '7801234567890',
          price: '12990.0',
          inventoryQuantity: 10,
          tracked: true,
        },
        {
          id: 'gid://shopify/ProductVariant/12',
          title: 'A3',
          sku: 'RES-A3',
          price: '13990.0',
          inventoryQuantity: 0,
          tracked: false,
        },
      ],
    },
    {
      id: 'gid://shopify/Product/2',
      title: 'Ácido grabador 37% jeringa',
      handle: 'acido-grabador',
      vendor: 'Marca Ejemplo A',
      variants: [
        {
          id: 'gid://shopify/ProductVariant/21',
          title: 'Default Title',
          sku: 'ACI-37',
          price: '4990.0',
          inventoryQuantity: 0,
          tracked: true,
        },
      ],
    },
  ];
}

/** POSTs a signed webhook (see MockShopify.webhook) to the public receiver. */
export function postWebhook(
  t: TestApp,
  hook: { body: string; headers: Record<string, string> },
) {
  let request = t.http().post('/webhooks/shopify');
  for (const [name, value] of Object.entries(hook.headers)) {
    request = request.set(name, value);
  }
  return request.send(hook.body);
}
