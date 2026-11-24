import {
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, PrismaClient } from '@dentsupply/db';
import {
  subscriptionStatus,
  type SubscriptionStatus,
} from '@dentsupply/catalog';
import { PRISMA } from '../../database.module.js';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import { apiError } from '../../identity/http/api-error.js';
import { can, type SupplierPermission } from '../domain/supplier-policy.js';
import type { SupplierMembershipContext } from '../http/supplier-request.js';

type Db = PrismaClient | Prisma.TransactionClient;

export const permissionDenied = () =>
  apiError(
    HttpStatus.FORBIDDEN,
    'SUPPLIER_PERMISSION_DENIED',
    'Tu rol en el proveedor no permite esta acción.',
  );

export const subscriptionRequired = () =>
  apiError(
    HttpStatus.FORBIDDEN,
    'SUBSCRIPTION_REQUIRED',
    'Tu proveedor no tiene una suscripción vigente: solo puedes ver el estado de la suscripción.',
  );

/** Membership and subscription lookups: the source of truth for supplier permissions. */
@Injectable()
export class SupplierAccessService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async findMembership(
    supplierId: string,
    userId: string,
    db: Db = this.prisma,
  ): Promise<SupplierMembershipContext | null> {
    const row = await db.supplierMembership.findFirst({
      where: { supplierId, userId },
    });
    return row
      ? {
          membershipId: row.id,
          supplierId: row.supplierId,
          userId: row.userId,
          role: row.role,
        }
      : null;
  }

  /** The caller's own (single) membership, if any. */
  async findOwn(
    userId: string,
    db: Db = this.prisma,
  ): Promise<SupplierMembershipContext | null> {
    const row = await db.supplierMembership.findUnique({ where: { userId } });
    return row
      ? {
          membershipId: row.id,
          supplierId: row.supplierId,
          userId: row.userId,
          role: row.role,
        }
      : null;
  }

  /** Subscription state computed from the periods and the current time. */
  async subscription(
    supplierId: string,
    db: Db = this.prisma,
  ): Promise<SubscriptionStatus> {
    const periods = await db.subscriptionPeriod.findMany({
      where: { supplierId },
      select: { startsAt: true, endsAt: true },
    });
    return subscriptionStatus(periods, this.clock.now());
  }

  /**
   * Runs `work` in a transaction with the supplier row locked, so concurrent
   * role changes, removals, departures and invitation changes cannot jointly
   * break an invariant (for example remove the last OWNER). The acting
   * member's membership and permission are re-checked inside the lock.
   */
  async withSupplierLock<T>(
    supplierId: string,
    actorUserId: string,
    permission: SupplierPermission | null,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      if (!(await lockSupplier(tx, supplierId))) throw new NotFoundException();
      const actor = await this.findMembership(supplierId, actorUserId, tx);
      if (!actor) throw new NotFoundException();
      if (permission && !can(actor.role, permission)) throw permissionDenied();
      return work(tx);
    });
  }
}

/** Serializes concurrent membership changes of one supplier. */
export async function lockSupplier(
  tx: Prisma.TransactionClient,
  supplierId: string,
): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM suppliers WHERE id = ${supplierId}::uuid FOR UPDATE`;
  return rows.length === 1;
}
