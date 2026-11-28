import {
  ConnectorRegistry,
  IngestionService,
  PrismaAuditLog,
  PrismaCatalogStore,
  SourceRegistryService,
  StaffNotificationService,
  SyncExecutor,
  SyncRequestOutbox,
  SyncScheduler,
  defaultSyncPolicy,
  type ExecutionOutcome,
  type SyncRunSummary,
} from '@dentsupply/catalog';
import { HttpRobotsPolicy } from '@dentsupply/egress';
import { PublicConnector, type PublicLimits } from '@dentsupply/integrations';
import type { TestApp } from './app.js';
import { PUBLIC_HOST, type TestEgress } from './mock-public-site.js';

export interface PublicRig {
  executor: SyncExecutor;
  connector: PublicConnector;
  scheduler: SyncScheduler;
  outbox: SyncRequestOutbox;
  run(
    sourceId: string,
    options?: { attempt?: number },
  ): Promise<ExecutionOutcome>;
}

/** The worker's side of the public indexer, wired to the test database. */
export function createPublicRig(
  t: TestApp,
  egress: TestEgress,
  options: { limits?: Partial<PublicLimits> } = {},
): PublicRig {
  const { prisma } = t;
  const store = new PrismaCatalogStore(prisma);
  const audit = new PrismaAuditLog(prisma);
  const connector = new PublicConnector({
    prisma,
    egress,
    now: () => t.clock.now(),
    ...(options.limits ? { limits: options.limits } : {}),
  });
  const connectors = new ConnectorRegistry().register('PUBLIC', connector);
  const executor = new SyncExecutor({
    prisma,
    store,
    ingestion: new IngestionService({ store, audit, clock: t.clock }),
    registry: new SourceRegistryService({ prisma, store, clock: t.clock }),
    notifier: new StaffNotificationService({
      prisma,
      store,
      mailer: t.mailer,
      audit,
      clock: t.clock,
    }),
    connectors,
    robots: new HttpRobotsPolicy(egress),
    audit,
    clock: t.clock,
  });
  const outbox = new SyncRequestOutbox(prisma);
  return {
    executor,
    connector,
    outbox,
    scheduler: new SyncScheduler({
      prisma,
      queue: outbox,
      kinds: () => connectors.kinds(),
      clock: t.clock,
    }),
    run: (sourceId, opts = {}) =>
      executor.execute({
        sourceId,
        attempt: opts.attempt ?? 1,
        maxAttempts: 5,
      }),
  };
}

/**
 * A PUBLIC source with a supplier, in the given state and with permission
 * evidence verified `evidenceAgeDays` ago (none when null).
 */
export async function createPublicSource(
  t: TestApp,
  options: {
    domain?: string;
    status?:
      'PENDING_VERIFICATION' | 'ACTIVE' | 'PAUSED' | 'SUSPENDED' | 'REVOKED';
    basis?: 'TERMS_AND_ROBOTS' | 'WRITTEN_PERMISSION';
    evidenceAgeDays?: number | null;
  } = {},
): Promise<{ sourceId: string; supplierId: string }> {
  const supplier = await t.prisma.supplier.create({
    data: { name: 'Sitio Público SpA', kind: 'EXTERNAL' },
  });
  const source = await t.prisma.source.create({
    data: {
      supplierId: supplier.id,
      name: 'Sitio público de prueba',
      kind: 'PUBLIC',
      isPrivateIntegration: false,
      status: options.status ?? 'ACTIVE',
      domain: options.domain ?? PUBLIC_HOST,
      syncPolicy: defaultSyncPolicy('PUBLIC') as unknown as object,
    },
  });
  const age =
    options.evidenceAgeDays === undefined ? 0 : options.evidenceAgeDays;
  if (age !== null) {
    await t.prisma.sourcePermissionEvidence.create({
      data: {
        sourceId: source.id,
        basis: options.basis ?? 'TERMS_AND_ROBOTS',
        reference: 'Términos de uso revisados',
        verifiedAt: new Date(t.clock.now().getTime() - age * 86_400_000),
      },
    });
  }
  return { sourceId: source.id, supplierId: supplier.id };
}

export function summaryOf(outcome: ExecutionOutcome): SyncRunSummary {
  if (outcome.status !== 'COMPLETED' && outcome.status !== 'PARTIAL') {
    throw new Error(`expected a finished run, got ${JSON.stringify(outcome)}`);
  }
  return outcome.summary;
}
