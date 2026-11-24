import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import { IdentityNotifier } from '../../identity/application/identity-notifier.js';
import {
  AUDIT,
  type AuditPort,
} from '../../identity/application/ports/audit.port.js';
import { apiError } from '../../identity/http/api-error.js';
import type { AuthenticatedIdentity } from '../../identity/http/identity-context.js';
import type { SupplierRequestInput } from '../http/schemas.js';
import {
  toSupplierRequestDto,
  type SupplierRequestDto,
} from './supplier-dto.js';
import {
  alreadySupplierMember,
  companyAlreadyRegistered,
  isUniqueViolation,
  notFound,
  requestAlreadyOpen,
  requestNotPending,
} from './supplier-errors.js';

/** HU-038: the SUPPLIER account's own commercial request. */
@Injectable()
export class SupplierRequestsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AUDIT) private readonly audit: AuditPort,
    @Inject(IdentityNotifier) private readonly notifier: IdentityNotifier,
  ) {}

  async submit(
    identity: AuthenticatedIdentity,
    input: SupplierRequestInput,
  ): Promise<SupplierRequestDto> {
    const userId = identity.user.id;
    if (!identity.user.emailVerified) {
      throw apiError(
        HttpStatus.FORBIDDEN,
        'SUPPLIER_REQUEST_NOT_ALLOWED',
        'Necesitas una cuenta verificada para enviar una solicitud de proveedor.',
      );
    }
    if (
      await this.prisma.supplierMembership.findUnique({ where: { userId } })
    ) {
      throw alreadySupplierMember();
    }
    const open = await this.prisma.supplierRequest.findFirst({
      where: { requesterId: userId, status: 'PENDING' },
      select: { id: true },
    });
    if (open) throw requestAlreadyOpen();
    if (
      await this.prisma.supplier.findUnique({
        where: { rut: input.rut },
        select: { id: true },
      })
    ) {
      await this.audit.record({
        actorUserId: userId,
        action: 'supplier_request.submit',
        result: 'company_already_registered',
        targetType: 'user',
        targetId: userId,
      });
      throw companyAlreadyRegistered();
    }

    let row;
    try {
      row = await this.prisma.supplierRequest.create({
        data: {
          requesterId: userId,
          legalName: input.legalName,
          rut: input.rut,
          website: input.website,
          contactName: input.contactName,
          contactPhone: input.contactPhone,
          platform: input.platform,
          message: input.message ?? null,
        },
      });
    } catch (error) {
      // The partial unique index is the last line of defense against two
      // concurrent submissions of the same account.
      if (isUniqueViolation(error, 'requesterId')) throw requestAlreadyOpen();
      throw error;
    }
    await this.audit.record({
      actorUserId: userId,
      action: 'supplier_request.submit',
      result: 'success',
      targetType: 'supplier_request',
      targetId: row.id,
    });
    await this.notifyStaff(row.legalName, row.rut);
    return toSupplierRequestDto(row);
  }

  /** The caller's latest request (any status), or null. */
  async mine(userId: string): Promise<SupplierRequestDto | null> {
    const row = await this.prisma.supplierRequest.findFirst({
      where: { requesterId: userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return row ? toSupplierRequestDto(row) : null;
  }

  /** Cancels the caller's own PENDING request; another's looks nonexistent. */
  async cancel(userId: string, requestId: string): Promise<SupplierRequestDto> {
    const claimed = await this.prisma.supplierRequest.updateMany({
      where: { id: requestId, requesterId: userId, status: 'PENDING' },
      data: { status: 'CANCELLED', decidedAt: new Date() },
    });
    const row = await this.prisma.supplierRequest.findFirst({
      where: { id: requestId, requesterId: userId },
    });
    if (!row) throw notFound();
    if (claimed.count !== 1) throw requestNotPending();
    await this.audit.record({
      actorUserId: userId,
      action: 'supplier_request.cancel',
      result: 'success',
      targetType: 'supplier_request',
      targetId: requestId,
    });
    return toSupplierRequestDto(row);
  }

  /** Alerts every PLATFORM_ADMIN; a delivery failure never fails the request. */
  private async notifyStaff(legalName: string, rut: string): Promise<void> {
    const admins = await this.prisma.platformRoleAssignment.findMany({
      where: { role: 'PLATFORM_ADMIN', user: { emailVerified: true } },
      select: { user: { select: { email: true } } },
    });
    for (const admin of admins) {
      await this.notifier.sendSupplierRequestSubmitted({
        to: admin.user.email,
        legalName,
        rut,
      });
    }
  }
}
