import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import {
  SubscriptionLifecycleService,
  rejectPeriod,
  subscriptionStatus,
} from '@dentsupply/catalog';
import { PRISMA } from '../../database.module.js';
import {
  AUDIT,
  type AuditPort,
} from '../../identity/application/ports/audit.port.js';
import { apiError } from '../../identity/http/api-error.js';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import type { SubscriptionPeriodInput } from '../http/schemas.js';
import {
  toPeriodDto,
  toSubscriptionDto,
  type PeriodDto,
  type SubscriptionDto,
} from './supplier-dto.js';
import { isExclusionViolation, notFound } from './supplier-errors.js';

const periodOverlap = () =>
  apiError(
    HttpStatus.CONFLICT,
    'PERIOD_OVERLAP',
    'El período se superpone con otro período de suscripción del mismo proveedor.',
  );

export interface StaffSupplierDto {
  id: string;
  name: string;
  rut: string | null;
  kind: 'ASSOCIATE' | 'EXTERNAL';
  subscription: SubscriptionDto;
}

/** HU-040: subscription periods registered by hand by a PLATFORM_ADMIN. */
@Injectable()
export class SubscriptionsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AUDIT) private readonly audit: AuditPort,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(SubscriptionLifecycleService)
    private readonly lifecycle: SubscriptionLifecycleService,
  ) {}

  async listSuppliers(): Promise<StaffSupplierDto[]> {
    const rows = await this.prisma.supplier.findMany({
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        rut: true,
        kind: true,
        subscriptionPeriods: { select: { startsAt: true, endsAt: true } },
      },
    });
    const now = this.clock.now();
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      rut: row.rut,
      kind: row.kind,
      subscription: toSubscriptionDto(
        subscriptionStatus(row.subscriptionPeriods, now),
      ),
    }));
  }

  async history(
    supplierId: string,
  ): Promise<{ subscription: SubscriptionDto; periods: PeriodDto[] }> {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id: supplierId },
      select: { id: true },
    });
    if (!supplier) throw notFound();
    const periods = await this.prisma.subscriptionPeriod.findMany({
      where: { supplierId },
      orderBy: { startsAt: 'asc' },
    });
    return {
      subscription: toSubscriptionDto(
        subscriptionStatus(periods, this.clock.now()),
      ),
      periods: periods.map(toPeriodDto),
    };
  }

  /**
   * Registers a period. Overlaps are rejected twice: here (friendly error,
   * under the supplier row lock) and by the exclusion constraint of the table
   * (the last line of defense under any race). Afterwards the supplier is
   * reconciled so a period in force reactivates it right away.
   */
  async register(
    adminUserId: string,
    supplierId: string,
    input: SubscriptionPeriodInput,
  ): Promise<{ period: PeriodDto; subscription: SubscriptionDto }> {
    let created;
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string; kind: string }[]>`
          SELECT id, kind::text AS kind FROM suppliers WHERE id = ${supplierId}::uuid FOR UPDATE`;
        const supplier = locked[0];
        if (!supplier) throw notFound();
        if (supplier.kind !== 'ASSOCIATE') {
          throw apiError(
            HttpStatus.CONFLICT,
            'SUPPLIER_NOT_ASSOCIATE',
            'Solo los proveedores asociados tienen suscripción.',
          );
        }
        const existing = await tx.subscriptionPeriod.findMany({
          where: { supplierId },
          select: { startsAt: true, endsAt: true },
        });
        const rejection = rejectPeriod(
          { startsAt: input.startsAt, endsAt: input.endsAt },
          existing,
        );
        if (rejection === 'ENDS_NOT_AFTER_START') {
          throw apiError(
            HttpStatus.BAD_REQUEST,
            'INVALID_PERIOD',
            'La fecha de término debe ser posterior a la de inicio.',
          );
        }
        if (rejection === 'OVERLAPS') throw periodOverlap();
        // From the first period on, the supplier follows its subscription.
        await tx.supplier.update({
          where: { id: supplierId },
          data: { subscriptionManaged: true },
        });
        return tx.subscriptionPeriod.create({
          data: {
            supplierId,
            startsAt: input.startsAt,
            endsAt: input.endsAt,
            paymentReference: input.paymentReference,
            createdById: adminUserId,
          },
        });
      });
    } catch (error) {
      if (isExclusionViolation(error)) throw periodOverlap();
      throw error;
    }
    await this.audit.record({
      actorUserId: adminUserId,
      action: 'subscription.period_registered',
      result: 'success',
      targetType: 'supplier',
      targetId: supplierId,
      metadata: {
        periodId: created.id,
        startsAt: created.startsAt.toISOString(),
        endsAt: created.endsAt.toISOString(),
      },
    });
    await this.lifecycle.reconcileSupplier(supplierId, this.clock.now());
    return {
      period: toPeriodDto(created),
      subscription: toSubscriptionDto(await this.statusOf(supplierId)),
    };
  }

  private async statusOf(supplierId: string) {
    const periods = await this.prisma.subscriptionPeriod.findMany({
      where: { supplierId },
      select: { startsAt: true, endsAt: true },
    });
    return subscriptionStatus(periods, this.clock.now());
  }
}
