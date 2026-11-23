import {
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import { apiError } from '../../identity/http/api-error.js';
import type { ClinicMembershipContext } from '../http/clinic-request.js';

type Db = PrismaClient | Prisma.TransactionClient;

/** Membership lookups: the single source of truth for clinic permissions. */
@Injectable()
export class ClinicAccessService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async findMembership(
    clinicId: string,
    userId: string,
    db: Db = this.prisma,
  ): Promise<ClinicMembershipContext | null> {
    const row = await db.clinicMembership.findUnique({
      where: { clinicId_userId: { clinicId, userId } },
    });
    return row
      ? {
          membershipId: row.id,
          clinicId: row.clinicId,
          userId: row.userId,
          role: row.role,
        }
      : null;
  }

  /**
   * Runs `work` in a transaction with the clinic row locked, so concurrent
   * role changes, removals, departures and invitation changes cannot jointly
   * break an invariant (for example remove the last ADMIN). The acting user's
   * membership (and ADMIN role when required) is re-checked inside the lock.
   */
  async withClinicLock<T>(
    clinicId: string,
    actorUserId: string,
    requireAdmin: boolean,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      if (!(await lockClinic(tx, clinicId))) throw new NotFoundException();
      const actor = await this.findMembership(clinicId, actorUserId, tx);
      if (!actor) throw new NotFoundException();
      if (requireAdmin && actor.role !== 'ADMIN') {
        throw apiError(
          HttpStatus.FORBIDDEN,
          'CLINIC_ADMIN_REQUIRED',
          'Esta acción requiere el rol de administrador de la clínica.',
        );
      }
      return work(tx);
    });
  }
}

/**
 * Serializes concurrent membership changes of one clinic (last-admin checks,
 * invitation acceptance) by locking the clinic row for the transaction.
 */
export async function lockClinic(
  tx: Prisma.TransactionClient,
  clinicId: string,
): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM clinics WHERE id = ${clinicId}::uuid FOR UPDATE`;
  return rows.length === 1;
}
