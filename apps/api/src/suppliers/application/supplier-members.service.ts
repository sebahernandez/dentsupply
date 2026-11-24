import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient, SupplierRole } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import {
  AUDIT,
  type AuditPort,
} from '../../identity/application/ports/audit.port.js';
import { wouldLeaveNoOwner } from '../domain/supplier-policy.js';
import { SupplierAccessService } from './supplier-access.service.js';
import { toMemberDto, type MemberDto } from './supplier-dto.js';
import { lastOwner, notFound } from './supplier-errors.js';

const MEMBER_SELECT = {
  id: true,
  role: true,
  joinedAt: true,
  user: { select: { name: true, email: true } },
} as const;

/** HU-041: members of a supplier; there is always at least one OWNER. */
@Injectable()
export class SupplierMembersService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AUDIT) private readonly audit: AuditPort,
    @Inject(SupplierAccessService)
    private readonly access: SupplierAccessService,
  ) {}

  /** Name, email, role and join date only. */
  async list(supplierId: string): Promise<MemberDto[]> {
    const rows = await this.prisma.supplierMembership.findMany({
      where: { supplierId },
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
      select: MEMBER_SELECT,
    });
    return rows.map(toMemberDto);
  }

  async changeRole(
    actorUserId: string,
    supplierId: string,
    memberId: string,
    role: SupplierRole,
  ): Promise<MemberDto> {
    const result = await this.access.withSupplierLock(
      supplierId,
      actorUserId,
      'members.manage',
      async (tx) => {
        const target = await tx.supplierMembership.findFirst({
          where: { id: memberId, supplierId },
        });
        // A member of another supplier looks nonexistent.
        if (!target) throw notFound();
        const ownerCount = await tx.supplierMembership.count({
          where: { supplierId, role: 'OWNER' },
        });
        if (
          wouldLeaveNoOwner({
            ownerCount,
            currentRole: target.role,
            nextRole: role,
          })
        ) {
          throw lastOwner();
        }
        const row = await tx.supplierMembership.update({
          where: { id: target.id },
          data: { role },
          select: MEMBER_SELECT,
        });
        return { row, previous: target.role };
      },
    );
    if (result.previous !== role) {
      await this.audit.record({
        actorUserId,
        action: 'supplier.member.role_change',
        result: 'success',
        targetType: 'supplier',
        targetId: supplierId,
        metadata: { memberId, from: result.previous, to: role },
      });
    }
    return toMemberDto(result.row);
  }

  async remove(
    actorUserId: string,
    supplierId: string,
    memberId: string,
  ): Promise<void> {
    await this.access.withSupplierLock(
      supplierId,
      actorUserId,
      'members.manage',
      async (tx) => {
        const target = await tx.supplierMembership.findFirst({
          where: { id: memberId, supplierId },
        });
        if (!target) throw notFound();
        await this.deleteMembership(tx, supplierId, target);
      },
    );
    await this.audit.record({
      actorUserId,
      action: 'supplier.member.remove',
      result: 'success',
      targetType: 'supplier',
      targetId: supplierId,
      metadata: { memberId },
    });
  }

  /** Voluntary departure of any member; the sole OWNER cannot leave. */
  async leave(actorUserId: string, supplierId: string): Promise<void> {
    await this.access.withSupplierLock(
      supplierId,
      actorUserId,
      null,
      async (tx) => {
        const target = await tx.supplierMembership.findFirst({
          where: { supplierId, userId: actorUserId },
        });
        if (!target) throw notFound();
        await this.deleteMembership(tx, supplierId, target);
      },
    );
    await this.audit.record({
      actorUserId,
      action: 'supplier.member.leave',
      result: 'success',
      targetType: 'supplier',
      targetId: supplierId,
    });
  }

  private async deleteMembership(
    tx: Parameters<Parameters<SupplierAccessService['withSupplierLock']>[3]>[0],
    supplierId: string,
    target: { id: string; role: SupplierRole },
  ): Promise<void> {
    const ownerCount = await tx.supplierMembership.count({
      where: { supplierId, role: 'OWNER' },
    });
    if (
      wouldLeaveNoOwner({
        ownerCount,
        currentRole: target.role,
        nextRole: null,
      })
    ) {
      throw lastOwner();
    }
    // Only the membership goes: the account is untouched, and the credentials
    // of the integrations belong to the supplier, so they keep working.
    await tx.supplierMembership.delete({ where: { id: target.id } });
  }
}
