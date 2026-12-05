import {
  IngestionService,
  PrismaAuditLog,
  PrismaCatalogStore,
  type FeedItem,
  type FeedReport,
  type FeedStream,
  type PublicationFeed,
} from '@dentsupply/catalog';
import type { TestApp } from '../support/app.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import {
  addSupplierMember,
  createPrivateSource,
  createSupplier,
  platformAdmin,
  supplierUser,
} from '../support/suppliers.js';

export interface DashboardWorld {
  supplierId: string;
  owner: Actor;
  manager: Actor;
  viewer: Actor;
  /** SUPPLIER account of another supplier. */
  other: Actor;
  otherSupplierId: string;
  admin: Actor;
  reviewer: Actor;
  /** Private WooCommerce source of the supplier. */
  sourceId: string;
}

export async function dashboardWorld(t: TestApp): Promise<DashboardWorld> {
  const owner = await supplierUser(t, 'Dueña Alfa');
  const manager = await supplierUser(t, 'Gerente Alfa');
  const viewer = await supplierUser(t, 'Lector Alfa');
  const other = await supplierUser(t, 'Dueño Beta');
  const admin = await platformAdmin(t, 'Admin');
  const reviewer = await signedInUser(t, { name: 'Revisor' });
  await t.prisma.platformRoleAssignment.create({
    data: { userId: reviewer.userId, role: 'CATALOG_REVIEWER' },
  });
  const alfa = await createSupplier(t, owner, { name: 'Proveedor Alfa SpA' });
  const beta = await createSupplier(t, other, { name: 'Proveedor Beta SpA' });
  await addSupplierMember(t, alfa.supplierId, manager, 'MANAGER');
  await addSupplierMember(t, alfa.supplierId, viewer, 'VIEWER');
  const { sourceId } = await createPrivateSource(t, alfa.supplierId, {
    kind: 'WOOCOMMERCE',
    name: 'Tienda Alfa',
  });
  await t.prisma.source.update({
    where: { id: sourceId },
    data: { domain: 'tienda-alfa.example.test' },
  });
  return {
    supplierId: alfa.supplierId,
    owner,
    manager,
    viewer,
    other,
    otherSupplierId: beta.supplierId,
    admin,
    reviewer,
    sourceId,
  };
}

/** A feed that yields the items and reports the given item errors. */
export class ReportingFeed implements PublicationFeed {
  constructor(
    private readonly items: FeedItem[],
    private readonly report: FeedReport = {
      itemErrors: [],
      unreadablePages: 0,
    },
    private readonly complete = true,
  ) {}
  async open(): Promise<FeedStream> {
    const { items, report, complete } = this;
    return {
      complete,
      async *batches() {
        yield items;
      },
      report: () => report,
    };
  }
}

export function ingestion(t: TestApp): IngestionService {
  return new IngestionService({
    store: new PrismaCatalogStore(t.prisma),
    audit: new PrismaAuditLog(t.prisma),
    clock: t.clock,
  });
}
