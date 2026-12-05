import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@dentsupply/db';
import {
  PLATFORM_AUDIT_PREFIXES,
  STAFF_ACTOR_LABEL,
  SUPPLIER_AUDIT_PREFIXES,
  isStaffAction,
  sanitizeAuditMetadata,
} from '@dentsupply/catalog';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import { PRISMA } from '../../database.module.js';

export const AUDIT_PAGE_SIZE = 50;
/** The OWNER reads the last 90 days of its supplier's audit (HU-059). */
export const SUPPLIER_AUDIT_DAYS = 90;

export interface AuditQuery {
  page: number;
  from?: Date;
  to?: Date;
  action?: string;
  targetType?: string;
  targetId?: string;
}

const prefixFilter = (
  prefixes: readonly string[],
): Prisma.AuditEventWhereInput => ({
  OR: prefixes.map((prefix) => ({ action: { startsWith: prefix } })),
});

/**
 * Read side of the audit log (HU-059). Both readers use an explicit ALLOWLIST
 * of action prefixes (see `audit-policy`): whatever is not listed, such as
 * events about professionals' documents, lists, comparisons, RFQ drafts or
 * searches, is never returned. Rows are read only; the table is immutable.
 */
@Injectable()
export class AuditReadService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** PLATFORM_ADMIN: platform and supplier events, filtered, paginated. */
  async platform(query: AuditQuery) {
    const and: Prisma.AuditEventWhereInput[] = [
      prefixFilter(PLATFORM_AUDIT_PREFIXES),
    ];
    this.filters(and, query);
    const where: Prisma.AuditEventWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.auditEvent.count({ where }),
      this.prisma.auditEvent.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * AUDIT_PAGE_SIZE,
        take: AUDIT_PAGE_SIZE,
        include: { actor: { select: { id: true, name: true } } },
      }),
    ]);
    return {
      page: query.page,
      pageSize: AUDIT_PAGE_SIZE,
      total,
      totalPages: Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE)),
      events: rows.map((row) => ({
        id: row.id,
        at: row.createdAt.toISOString(),
        action: row.action,
        result: row.result,
        target: { type: row.targetType, id: row.targetId },
        actor: row.actor ? { id: row.actor.id, name: row.actor.name } : null,
        metadata: sanitizeAuditMetadata(
          row.metadata as Record<string, unknown>,
        ),
      })),
    };
  }

  /**
   * OWNER: the member, role, integration and subscription events of ONE
   * supplier of the last 90 days. Staff actors are a generic label.
   */
  async supplier(supplierId: string, query: AuditQuery) {
    const now = this.clock.now();
    const since = new Date(now.getTime() - SUPPLIER_AUDIT_DAYS * 86_400_000);
    const sources = await this.prisma.source.findMany({
      where: { supplierId },
      select: { id: true },
    });
    const and: Prisma.AuditEventWhereInput[] = [
      prefixFilter(SUPPLIER_AUDIT_PREFIXES),
      { createdAt: { gte: since } },
      {
        OR: [
          { targetType: 'supplier', targetId: supplierId },
          {
            targetType: 'source',
            targetId: { in: sources.map((source) => source.id) },
          },
          { metadata: { path: ['supplierId'], equals: supplierId } },
        ],
      },
    ];
    this.filters(and, query);
    const where: Prisma.AuditEventWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.auditEvent.count({ where }),
      this.prisma.auditEvent.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * AUDIT_PAGE_SIZE,
        take: AUDIT_PAGE_SIZE,
        include: { actor: { select: { id: true, name: true } } },
      }),
    ]);
    const staff = new Set(
      (
        await this.prisma.platformRoleAssignment.findMany({
          where: {
            userId: {
              in: rows.flatMap((row) =>
                row.actorUserId ? [row.actorUserId] : [],
              ),
            },
          },
          select: { userId: true },
        })
      ).map((row) => row.userId),
    );
    return {
      page: query.page,
      pageSize: AUDIT_PAGE_SIZE,
      total,
      totalPages: Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE)),
      events: rows.map((row) => {
        const isStaff =
          isStaffAction(row.action) ||
          (row.actorUserId !== null && staff.has(row.actorUserId));
        return {
          id: row.id,
          at: row.createdAt.toISOString(),
          action: row.action,
          result: row.result,
          target: { type: row.targetType, id: row.targetId },
          // A person of the staff is never identified to a supplier.
          actor:
            row.actorUserId === null || row.actor === null
              ? isStaff
                ? { kind: 'STAFF' as const, label: STAFF_ACTOR_LABEL }
                : { kind: 'SYSTEM' as const }
              : isStaff
                ? { kind: 'STAFF' as const, label: STAFF_ACTOR_LABEL }
                : { kind: 'MEMBER' as const, name: row.actor.name },
          metadata: sanitizeAuditMetadata(
            row.metadata as Record<string, unknown>,
          ),
        };
      }),
    };
  }

  private filters(and: Prisma.AuditEventWhereInput[], query: AuditQuery): void {
    if (query.from || query.to) {
      and.push({
        createdAt: {
          ...(query.from ? { gte: query.from } : {}),
          ...(query.to ? { lte: query.to } : {}),
        },
      });
    }
    // The action filter narrows the allowlist, it never widens it.
    if (query.action) and.push({ action: { startsWith: query.action } });
    if (query.targetType) and.push({ targetType: query.targetType });
    if (query.targetId) and.push({ targetId: query.targetId });
  }
}
