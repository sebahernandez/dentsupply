import { HttpException, Inject, Injectable } from '@nestjs/common';
import {
  Prisma,
  type PrismaClient,
  type SupplierRequestStatus,
} from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import { IdentityNotifier } from '../../identity/application/identity-notifier.js';
import {
  AUDIT,
  type AuditPort,
} from '../../identity/application/ports/audit.port.js';
import {
  toStaffSupplierRequestDto,
  type StaffSupplierRequestDto,
} from './supplier-dto.js';
import {
  alreadySupplierMember,
  companyAlreadyRegistered,
  conflictOfInterest,
  isUniqueViolation,
  notFound,
  requestNotPending,
} from './supplier-errors.js';

const REQUEST_INCLUDE = {
  requester: { select: { id: true, name: true, email: true } },
  decidedBy: { select: { id: true, name: true } },
} as const;

/** HU-039: only a PLATFORM_ADMIN decides; the route guard already checked the role. */
@Injectable()
export class SupplierApprovalService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AUDIT) private readonly audit: AuditPort,
    @Inject(IdentityNotifier) private readonly notifier: IdentityNotifier,
  ) {}

  /**
   * The queue (HU-057): PENDING by default, oldest first. A status filters to
   * the decided or cancelled ones (with who decided and when); `ALL` lists
   * every request with the PENDING ones first, oldest to newest, then the
   * rest by decision date, newest first.
   */
  async queue(
    status: SupplierRequestStatus | 'ALL' = 'PENDING',
  ): Promise<StaffSupplierRequestDto[]> {
    if (status === 'ALL') {
      const [pending, others] = await Promise.all([
        this.prisma.supplierRequest.findMany({
          where: { status: 'PENDING' },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          include: REQUEST_INCLUDE,
        }),
        this.prisma.supplierRequest.findMany({
          where: { status: { not: 'PENDING' } },
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          include: REQUEST_INCLUDE,
        }),
      ]);
      return [...pending, ...others].map(toStaffSupplierRequestDto);
    }
    const rows = await this.prisma.supplierRequest.findMany({
      where: { status },
      orderBy:
        status === 'PENDING'
          ? [{ createdAt: 'asc' }, { id: 'asc' }]
          : [{ updatedAt: 'desc' }, { id: 'asc' }],
      include: REQUEST_INCLUDE,
    });
    return rows.map(toStaffSupplierRequestDto);
  }

  /**
   * Creates the ASSOCIATE supplier from the request, with the requester as
   * OWNER and without any subscription. Everything happens in one transaction
   * with the request row locked, and the unique RUT of the supplier decides a
   * race between two requests of the same company: the loser sees "already
   * registered" and stays PENDING.
   */
  async approve(
    adminUserId: string,
    requestId: string,
    note: string | undefined,
  ): Promise<StaffSupplierRequestDto> {
    let outcome;
    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        const request = await this.lockPending(tx, requestId, adminUserId);
        if (
          await tx.supplier.findUnique({
            where: { rut: request.rut },
            select: { id: true },
          })
        ) {
          throw companyAlreadyRegistered();
        }
        const supplier = await tx.supplier.create({
          data: {
            name: request.legalName,
            kind: 'ASSOCIATE',
            // No subscription yet: private integrations stay inactive until
            // the first period is registered (HU-040).
            status: 'SUSPENDED',
            subscriptionManaged: true,
            rut: request.rut,
            website: request.website,
            contactName: request.contactName,
            contactPhone: request.contactPhone,
            platform: request.platform,
          },
        });
        await tx.supplierMembership.create({
          data: {
            supplierId: supplier.id,
            userId: request.requesterId,
            role: 'OWNER',
          },
        });
        const now = new Date();
        const updated = await tx.supplierRequest.update({
          where: { id: request.id },
          data: {
            status: 'APPROVED',
            decidedAt: now,
            decidedById: adminUserId,
            decisionNote: note ?? null,
            supplierId: supplier.id,
          },
          include: REQUEST_INCLUDE,
        });
        return { updated, supplierId: supplier.id };
      });
    } catch (error) {
      if (isUniqueViolation(error, 'rut')) throw companyAlreadyRegistered();
      if (isUniqueViolation(error, 'userId')) throw alreadySupplierMember();
      await this.auditRefusal(error, adminUserId, requestId);
      throw error;
    }
    await this.audit.record({
      actorUserId: adminUserId,
      action: 'supplier_request.approve',
      result: 'success',
      targetType: 'supplier_request',
      targetId: requestId,
      metadata: { supplierId: outcome.supplierId, hasNote: note !== undefined },
    });
    await this.notifier.sendSupplierRequestApproved({
      to: outcome.updated.requester.email,
      legalName: outcome.updated.legalName,
    });
    return toStaffSupplierRequestDto(outcome.updated);
  }

  async reject(
    adminUserId: string,
    requestId: string,
    reason: string,
  ): Promise<StaffSupplierRequestDto> {
    const updated = await this.prisma
      .$transaction(async (tx) => {
        const request = await this.lockPending(tx, requestId, adminUserId);
        return tx.supplierRequest.update({
          where: { id: request.id },
          data: {
            status: 'REJECTED',
            decidedAt: new Date(),
            decidedById: adminUserId,
            rejectionReason: reason,
          },
          include: REQUEST_INCLUDE,
        });
      })
      .catch(async (error: unknown) => {
        await this.auditRefusal(error, adminUserId, requestId);
        throw error;
      });
    await this.audit.record({
      actorUserId: adminUserId,
      action: 'supplier_request.reject',
      result: 'success',
      targetType: 'supplier_request',
      targetId: requestId,
    });
    await this.notifier.sendSupplierRequestRejected({
      to: updated.requester.email,
      legalName: updated.legalName,
      reason,
    });
    return toStaffSupplierRequestDto(updated);
  }

  /** A conflict of interest is audited even though nothing changed. */
  private async auditRefusal(
    error: unknown,
    adminUserId: string,
    requestId: string,
  ): Promise<void> {
    const code = (
      error instanceof HttpException
        ? (error.getResponse() as { code?: string })
        : {}
    ).code;
    if (code !== 'CONFLICT_OF_INTEREST') return;
    await this.audit.record({
      actorUserId: adminUserId,
      action: 'supplier_request.decide',
      result: 'conflict_of_interest',
      targetType: 'supplier_request',
      targetId: requestId,
    });
  }

  /**
   * Locks the request row and checks that it can still be decided by this
   * admin: it must be PENDING and the admin must not be its requester nor hold
   * a role in any supplier (conflict of interest).
   */
  private async lockPending(
    tx: Prisma.TransactionClient,
    requestId: string,
    adminUserId: string,
  ) {
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM supplier_requests WHERE id = ${requestId}::uuid FOR UPDATE`;
    if (locked.length === 0) throw notFound();
    const request = await tx.supplierRequest.findUniqueOrThrow({
      where: { id: requestId },
    });
    if (request.status !== 'PENDING') throw requestNotPending();
    const holdsRole = await tx.supplierMembership.findUnique({
      where: { userId: adminUserId },
      select: { id: true },
    });
    if (request.requesterId === adminUserId || holdsRole) {
      throw conflictOfInterest();
    }
    return request;
  }
}
