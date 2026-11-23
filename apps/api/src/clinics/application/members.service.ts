import {
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ClinicRole, Prisma, PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import {
  AUDIT,
  type AuditPort,
} from '../../identity/application/ports/audit.port.js';
import { apiError } from '../../identity/http/api-error.js';
import { wouldLeaveNoAdmin } from '../domain/clinic-policy.js';
import { ClinicAccessService } from './clinic-access.service.js';
import { toMemberDto, type MemberDto } from './clinic-dto.js';

const lastAdmin = () =>
  apiError(
    HttpStatus.CONFLICT,
    'LAST_ADMIN',
    'La clínica debe conservar al menos un administrador. Asigna el rol de administrador a otro miembro primero.',
  );

@Injectable()
export class MembersService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AUDIT) private readonly audit: AuditPort,
    @Inject(ClinicAccessService) private readonly access: ClinicAccessService,
  ) {}

  /** Name, email, specialty, role and join date only (HU-015). */
  async list(clinicId: string): Promise<MemberDto[]> {
    const rows = await this.prisma.clinicMembership.findMany({
      where: { clinicId },
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        role: true,
        joinedAt: true,
        user: { select: { name: true, email: true, specialty: true } },
      },
    });
    return rows.map(toMemberDto);
  }

  async changeRole(
    actorUserId: string,
    clinicId: string,
    memberId: string,
    role: ClinicRole,
  ): Promise<MemberDto> {
    const updated = await this.access.withClinicLock(
      clinicId,
      actorUserId,
      true,
      async (tx) => {
        const target = await tx.clinicMembership.findFirst({
          where: { id: memberId, clinicId },
        });
        if (!target) throw new NotFoundException();
        const adminCount = await tx.clinicMembership.count({
          where: { clinicId, role: 'ADMIN' },
        });
        if (
          wouldLeaveNoAdmin({
            adminCount,
            currentRole: target.role,
            nextRole: role,
          })
        ) {
          throw lastAdmin();
        }
        const row = await tx.clinicMembership.update({
          where: { id: target.id },
          data: { role },
          select: {
            id: true,
            role: true,
            joinedAt: true,
            user: { select: { name: true, email: true, specialty: true } },
          },
        });
        return { row, previous: target.role };
      },
    );
    if (updated.previous !== role) {
      await this.audit.record({
        actorUserId,
        action: 'clinic.member.role_change',
        result: 'success',
        targetType: 'clinic',
        targetId: clinicId,
        metadata: { memberId, from: updated.previous, to: role },
      });
    }
    return toMemberDto(updated.row);
  }

  /** An ADMIN removes any member (even another ADMIN) while one ADMIN remains. */
  async remove(
    actorUserId: string,
    clinicId: string,
    memberId: string,
  ): Promise<void> {
    await this.access.withClinicLock(clinicId, actorUserId, true, (tx) =>
      this.deleteMembership(tx, clinicId, { id: memberId }),
    );
    await this.audit.record({
      actorUserId,
      action: 'clinic.member.remove',
      result: 'success',
      targetType: 'clinic',
      targetId: clinicId,
      metadata: { memberId },
    });
  }

  /** Voluntary departure; the sole ADMIN cannot leave. */
  async leave(actorUserId: string, clinicId: string): Promise<void> {
    await this.access.withClinicLock(clinicId, actorUserId, false, (tx) =>
      this.deleteMembership(tx, clinicId, { userId: actorUserId }),
    );
    await this.audit.record({
      actorUserId,
      action: 'clinic.member.leave',
      result: 'success',
      targetType: 'clinic',
      targetId: clinicId,
    });
  }

  private async deleteMembership(
    tx: Prisma.TransactionClient,
    clinicId: string,
    which: { id: string } | { userId: string },
  ): Promise<void> {
    const target = await tx.clinicMembership.findFirst({
      where: { clinicId, ...which },
    });
    if (!target) throw new NotFoundException();
    const adminCount = await tx.clinicMembership.count({
      where: { clinicId, role: 'ADMIN' },
    });
    if (
      wouldLeaveNoAdmin({
        adminCount,
        currentRole: target.role,
        nextRole: null,
      })
    ) {
      throw lastAdmin();
    }
    // Only the membership goes: the account, other memberships and private
    // resources of the user are untouched. Coming back needs a new invitation.
    await tx.clinicMembership.delete({ where: { id: target.id } });
  }
}
