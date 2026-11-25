import { expect } from 'vitest';
import {
  ConnectorRegistry,
  IngestionService,
  MatchingService,
  PrismaAuditLog,
  PrismaCatalogStore,
  SourceRegistryService,
  StaffNotificationService,
  SupplierNotificationService,
  SyncExecutor,
  SyncRequestOutbox,
  SyncScheduler,
  type ExecutionOutcome,
} from '@dentsupply/catalog';
import type { EgressClient } from '@dentsupply/egress';
import {
  WooCommerceConnector,
  WooCommerceCredentialService,
} from '@dentsupply/integrations';
import type { TestApp } from './app.js';
import type { Actor } from './clinics.js';
import {
  WOO_HOST,
  type MockWooCommerce,
  type MockWooProduct,
} from './mock-woocommerce.js';
import { captureLogs } from './shopify.js';

export const STORE_URL = `https://${WOO_HOST}`;

/** POST /suppliers/:id/integrations/woocommerce/connect. */
export function connectRequest(
  actor: Actor,
  supplierId: string,
  storeUrl: string,
) {
  return actor.req(
    'post',
    `/suppliers/${supplierId}/integrations/woocommerce/connect`,
    { storeUrl },
  );
}

/** What the merchant's WordPress does after the merchant approves. */
export async function startConnect(
  actor: Actor,
  mock: MockWooCommerce,
  supplierId: string,
  host: string = WOO_HOST,
  options: { permissions?: 'read' | 'write' | 'read_write' } = {},
) {
  const res = await connectRequest(actor, supplierId, `https://${host}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const authorizationUrl = res.body.authorizationUrl as string;
  const approval = mock.authorize(host, authorizationUrl, options);
  return { authorizationUrl, approval, token: approval.body.user_id };
}

/** The POST WooCommerce makes to callback_url (no session, no signature). */
export function postCallback(t: TestApp, callbackUrl: string, body: unknown) {
  return t
    .http()
    .post(new URL(callbackUrl).pathname)
    .send(body as object);
}

/** The browser coming back to return_url (with the session of the actor). */
export function visitReturn(
  actor: Actor,
  returnUrl: string,
  query: Record<string, string>,
) {
  const url = new URL(returnUrl);
  const qs = new URLSearchParams(query).toString();
  return actor.req('get', `${url.pathname}?${qs}`);
}

/** Full happy path: connect, approve, callback, return. */
export async function connectStore(
  t: TestApp,
  actor: Actor,
  mock: MockWooCommerce,
  supplierId: string,
  host: string = WOO_HOST,
): Promise<{ sourceId: string; location: string; consumerKey: string }> {
  const started = await startConnect(actor, mock, supplierId, host);
  await postCallback(
    t,
    started.approval.callbackUrl,
    started.approval.body,
  ).expect(200);
  const res = await visitReturn(actor, started.approval.returnUrl, {
    success: '1',
    user_id: started.token,
  }).expect(302);
  const location = res.headers.location as string;
  expect(new URL(location).searchParams.get('woocommerce')).toBe('connected');
  const source = await t.prisma.source.findFirstOrThrow({
    where: { supplierId, kind: 'WOOCOMMERCE', domain: host },
  });
  return {
    sourceId: source.id,
    location,
    consumerKey: started.approval.consumerKey,
  };
}

export interface WooSyncRig {
  executor: SyncExecutor;
  connector: WooCommerceConnector;
  credentials: WooCommerceCredentialService;
  syncOutbox: SyncRequestOutbox;
  scheduler: SyncScheduler;
  matching: MatchingService;
  logs: ReturnType<typeof captureLogs>;
  run(
    sourceId: string,
    options?: { scope?: 'FULL' | 'INCREMENTAL'; attempt?: number },
  ): Promise<ExecutionOutcome>;
}

/**
 * The worker's side of the integration, wired to the test database and to the
 * SAME egress client and credential service the API uses.
 */
export function createWooSyncRig(t: TestApp, egress: EgressClient): WooSyncRig {
  const { prisma } = t;
  const logs = captureLogs();
  const store = new PrismaCatalogStore(prisma);
  const audit = new PrismaAuditLog(prisma);
  const credentials = t.app.get(WooCommerceCredentialService);
  const connector = new WooCommerceConnector({ prisma, credentials, egress });
  const connectors = new ConnectorRegistry().register('WOOCOMMERCE', connector);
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
    supplierNotifier: new SupplierNotificationService({
      prisma,
      mailer: t.mailer,
      logger: logs.logger,
    }),
    connectors,
    audit,
    clock: t.clock,
    logger: logs.logger,
  });
  const syncOutbox = new SyncRequestOutbox(prisma);
  return {
    executor,
    connector,
    credentials,
    syncOutbox,
    scheduler: new SyncScheduler({
      prisma,
      queue: syncOutbox,
      kinds: () => connectors.kinds(),
      clock: t.clock,
    }),
    matching: new MatchingService({ prisma, audit, logger: logs.logger }),
    logs,
    run: (sourceId, options = {}) =>
      executor.execute({
        sourceId,
        attempt: options.attempt ?? 1,
        maxAttempts: 5,
        ...(options.scope ? { scope: options.scope } : {}),
      }),
  };
}

/** A small fictitious catalog in CLP (zero-decimal currency). */
export function sampleWooProducts(modified: Date): MockWooProduct[] {
  return [
    {
      id: 11,
      name: 'Resina Compuesta Flow',
      sku: 'RES-A2',
      price: '12990.00',
      manage_stock: true,
      stock_quantity: 10,
      stock_status: 'instock',
      global_unique_id: '7801234567890',
      brands: [{ id: 1, name: 'Marca Ejemplo A', slug: 'marca-ejemplo-a' }],
      modified,
    },
    {
      id: 12,
      name: 'Ácido grabador 37% jeringa',
      sku: 'ACI-37',
      price: '4990.00',
      manage_stock: false,
      stock_status: 'instock',
      brands: [{ id: 1, name: 'Marca Ejemplo A', slug: 'marca-ejemplo-a' }],
      modified,
    },
    {
      id: 13,
      name: 'Composite Universal',
      type: 'variable',
      sku: 'COMP',
      modified,
      variations: [
        {
          id: 131,
          sku: 'COMP-A2',
          price: '24990',
          manage_stock: true,
          stock_quantity: 4,
          stock_status: 'instock',
          attributes: [{ id: 1, name: 'Tono', option: 'A2' }],
        },
        {
          id: 132,
          sku: 'COMP-A3',
          price: '24990',
          manage_stock: false,
          stock_status: 'outofstock',
          attributes: [{ id: 1, name: 'Tono', option: 'A3' }],
        },
      ],
    },
  ];
}
