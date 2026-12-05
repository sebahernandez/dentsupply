import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  Prisma,
  PrismaClient,
  SourceKind,
  SupplierPlatform,
  SupplierRole,
} from '@dentsupply/db';
import {
  integrationHealth,
  SupplierSuspensionService,
} from '@dentsupply/catalog';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import { PRISMA } from '../../database.module.js';
import {
  AUDIT,
  type AuditPort,
} from '../../identity/application/ports/audit.port.js';
import { apiError } from '../../identity/http/api-error.js';
import { can } from '../domain/supplier-policy.js';
import type { SupplierMembershipContext } from '../http/supplier-request.js';
import { SupplierAccessService } from './supplier-access.service.js';
import { SupplierCatalogService } from './supplier-catalog.service.js';
import { SupplierMembersService } from './supplier-members.service.js';
import {
  toPeriodDto,
  toSourceDto,
  toSubscriptionDto,
  type LastSyncDto,
  type MemberDto,
  type PeriodDto,
  type SourceDto,
  type SubscriptionDto,
} from './supplier-dto.js';
import { notFound } from './supplier-errors.js';

export interface MySupplierDto {
  id: string;
  name: string;
  role: SupplierRole;
  subscription: SubscriptionDto;
}

export interface OverviewDto {
  supplier: {
    id: string;
    name: string;
    rut: string | null;
    website: string | null;
    platform: SupplierPlatform | null;
  };
  role: SupplierRole;
  subscription: SubscriptionDto;
  /** Only for roles that manage members (OWNER). */
  members: MemberDto[] | null;
  sources: SourceDto[];
  /**
   * Publication counts and the sources whose last sync FAILED (HU-051). Zero
   * and empty for a supplier that never synced: nothing is invented.
   */
  summary: {
    current: number;
    notCurrent: number;
    inReview: number;
    failedSources: { id: string; name: string }[];
  };
  /** Where the panel links to (HU-053, HU-055). Never an upsell. */
  links: { catalog: string; analytics: string };
}

/**
 * How to finish revoking access from the store itself (HU-041). The key is
 * stable for the web; the text is the Spanish copy to show.
 */
const REVOCATION_INSTRUCTIONS: Record<
  SourceKind,
  { key: string; text: string }
> = {
  SHOPIFY: {
    key: 'REVOKE_SHOPIFY_APP',
    text: 'Para terminar de revocar el acceso, desinstala la aplicación de DentSupply desde el administrador de tu tienda Shopify (Configuración > Aplicaciones y canales de venta).',
  },
  WOOCOMMERCE: {
    key: 'REVOKE_WOOCOMMERCE_KEYS',
    text: 'Para terminar de revocar el acceso, elimina las claves de DentSupply en tu tienda WooCommerce (WooCommerce > Ajustes > Avanzado > API REST).',
  },
  PUBLIC: {
    key: 'REVOKE_GENERIC',
    text: 'Revisa en tu tienda si quedó algún acceso o clave creado para DentSupply y revócalo desde allí.',
  },
  FILE_IMPORT: {
    key: 'REVOKE_GENERIC',
    text: 'Revisa en tu tienda si quedó algún acceso o clave creado para DentSupply y revócalo desde allí.',
  },
};

/** HU-040/HU-041: the minimal supplier panel API (the real panel UI is 7f). */
@Injectable()
export class SupplierPanelService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AUDIT) private readonly audit: AuditPort,
    @Inject(SupplierAccessService)
    private readonly access: SupplierAccessService,
    @Inject(SupplierMembersService)
    private readonly members: SupplierMembersService,
    @Inject(SupplierSuspensionService)
    private readonly suspension: SupplierSuspensionService,
    @Inject(SupplierCatalogService)
    private readonly catalog: SupplierCatalogService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** The caller's supplier (a SUPPLIER account has at most one), or null. */
  async mine(userId: string): Promise<MySupplierDto | null> {
    const membership = await this.access.findOwn(userId);
    if (!membership) return null;
    const supplier = await this.prisma.supplier.findUniqueOrThrow({
      where: { id: membership.supplierId },
      select: { id: true, name: true },
    });
    return {
      id: supplier.id,
      name: supplier.name,
      role: membership.role,
      subscription: toSubscriptionDto(
        await this.access.subscription(supplier.id),
      ),
    };
  }

  /**
   * The subscription status: the ONE panel endpoint that works without a
   * subscription in force. Every role sees the state; only the OWNER also gets
   * the periods with their payment references.
   */
  async subscription(
    membership: SupplierMembershipContext,
  ): Promise<{ subscription: SubscriptionDto; periods: PeriodDto[] | null }> {
    const subscription = toSubscriptionDto(
      await this.access.subscription(membership.supplierId),
    );
    if (!can(membership.role, 'subscription.history')) {
      return { subscription, periods: null };
    }
    const periods = await this.prisma.subscriptionPeriod.findMany({
      where: { supplierId: membership.supplierId },
      orderBy: { startsAt: 'asc' },
    });
    return { subscription, periods: periods.map(toPeriodDto) };
  }

  async overview(membership: SupplierMembershipContext): Promise<OverviewDto> {
    const supplier = await this.prisma.supplier.findUniqueOrThrow({
      where: { id: membership.supplierId },
      select: {
        id: true,
        name: true,
        rut: true,
        website: true,
        platform: true,
      },
    });
    const sources = await this.sources(supplier.id);
    const counts = await this.catalog.counts(supplier.id);
    return {
      supplier,
      role: membership.role,
      subscription: toSubscriptionDto(
        await this.access.subscription(supplier.id),
      ),
      members: can(membership.role, 'members.view')
        ? await this.members.list(supplier.id)
        : null,
      sources,
      summary: {
        ...counts,
        failedSources: sources
          .filter((source) => source.lastSync?.status === 'FAILED')
          .map((source) => ({ id: source.id, name: source.name })),
      },
      links: {
        catalog: `/suppliers/${supplier.id}/catalog`,
        analytics: `/suppliers/${supplier.id}/analytics`,
      },
    };
  }

  async sources(supplierId: string): Promise<SourceDto[]> {
    return this.sourcesWhere({ supplierId });
  }

  /**
   * The private integrations that still hold credentials: what an OWNER or
   * MANAGER may disconnect even without a subscription in force (HU-040).
   */
  async connectedIntegrations(supplierId: string): Promise<SourceDto[]> {
    return this.sourcesWhere({
      supplierId,
      isPrivateIntegration: true,
      credential: { isNot: null },
    });
  }

  private async sourcesWhere(
    where: Prisma.SourceWhereInput,
  ): Promise<SourceDto[]> {
    const rows = await this.prisma.source.findMany({
      where,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        kind: true,
        status: true,
        isPrivateIntegration: true,
        domain: true,
        createdAt: true,
      },
    });
    if (rows.length === 0) return [];
    const successes = await this.prisma.syncRun.groupBy({
      by: ['sourceId'],
      where: {
        sourceId: { in: rows.map((row) => row.id) },
        status: 'COMPLETED',
      },
      _max: { finishedAt: true },
    });
    const lastSuccess = new Map(
      successes.map((row) => [row.sourceId, row._max.finishedAt]),
    );
    const now = this.clock.now();
    // The latest FINISHED run of each source (a RUNNING one proves nothing).
    const runs = await this.prisma.syncRun.findMany({
      where: {
        sourceId: { in: rows.map((row) => row.id) },
        status: { not: 'RUNNING' },
      },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      distinct: ['sourceId'],
      select: {
        sourceId: true,
        status: true,
        finishedAt: true,
        stopReason: true,
        errorCode: true,
      },
    });
    const bySource = new Map(runs.map((run) => [run.sourceId, run]));
    return rows.map((row) => {
      const run = bySource.get(row.id);
      return toSourceDto(
        row,
        run
          ? {
              status: run.status as LastSyncDto['status'],
              finishedAt: run.finishedAt,
              stopReason: run.stopReason,
              errorCode: run.errorCode,
            }
          : null,
        row.isPrivateIntegration
          ? integrationHealth({
              sourceStatus: row.status,
              lastRunStatus: run
                ? (run.status as 'COMPLETED' | 'FAILED' | 'PARTIAL')
                : null,
              lastSuccessAt: lastSuccess.get(row.id) ?? null,
              connectedAt: row.createdAt,
              now,
            })
          : null,
      );
    });
  }

  /**
   * Disconnects a private integration: its credentials are deleted at once,
   * the source becomes REVOKED and its publications NOT_CURRENT. The response
   * tells how to revoke the access in the store as well. Idempotent.
   */
  async disconnect(actorUserId: string, supplierId: string, sourceId: string) {
    // Another supplier's source looks nonexistent.
    const source = await this.prisma.source.findFirst({
      where: { id: sourceId, supplierId },
      select: { id: true, kind: true, isPrivateIntegration: true },
    });
    if (!source) throw notFound();
    if (!source.isPrivateIntegration) {
      throw apiError(
        HttpStatus.CONFLICT,
        'NOT_A_PRIVATE_INTEGRATION',
        'Solo se pueden desconectar las integraciones privadas de tu tienda.',
      );
    }
    await this.suspension.revokeSource(source.id);
    await this.audit.record({
      actorUserId,
      action: 'supplier.integration.disconnect',
      result: 'success',
      targetType: 'source',
      targetId: source.id,
      metadata: { supplierId },
    });
    const instructions = REVOCATION_INSTRUCTIONS[source.kind];
    return {
      source: { id: source.id, status: 'REVOKED' as const },
      credentialsDeleted: true,
      revocation: {
        instructionsKey: instructions.key,
        instructions: instructions.text,
      },
    };
  }
}
