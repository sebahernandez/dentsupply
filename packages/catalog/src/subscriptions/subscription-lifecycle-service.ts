import { Prisma, type PrismaClient } from '@dentsupply/db';
import {
  noopLogger,
  systemClock,
  type AuditLog,
  type Clock,
  type LoggerPort,
} from '../application/ports.js';
import type { SupplierSuspensionService } from '../application/supplier-suspension-service.js';
import type { PrismaCatalogStore } from '../infrastructure/prisma-catalog-store.js';
import {
  coverageEnd,
  crossedThresholds,
  isSubscribed,
} from './subscription-policy.js';
import {
  subscriptionReminderMail,
  type SubscriptionMailer,
} from './subscription-mail.js';
import type { ReconciliationQueue } from './sync-request-outbox.js';

export type ReconcileOutcome = 'suspended' | 'reactivated' | 'unchanged';

export interface SweepResult {
  suppliersChecked: number;
  suspended: number;
  reactivated: number;
  remindersSent: number;
}

export interface SubscriptionLifecycleDeps {
  prisma: PrismaClient;
  store: PrismaCatalogStore;
  suspension: SupplierSuspensionService;
  audit: AuditLog;
  mailer: SubscriptionMailer;
  reconciliation: ReconciliationQueue;
  clock?: Clock;
  logger?: LoggerPort;
}

/**
 * Keeps the state of a supplier equal to what its subscription periods say
 * (HU-040). The state is DERIVED from the periods and the time, so every
 * operation is idempotent and safe to repeat: the worker sweeps every minute,
 * and the API reconciles right after a period is registered.
 *
 *  - Expiry (no period in force): the supplier and its private integrations
 *    become SUSPENDED and their publications NOT_CURRENT, through the existing
 *    SupplierSuspensionService. Credentials are not touched and public sources
 *    are unaffected.
 *  - Reactivation (a period in force again): the supplier and its SUSPENDED
 *    private integrations become ACTIVE and a full reconciliation is requested
 *    for each, which brings the publications it still sees back to ACTIVE.
 *
 * Only suppliers created from an approved request (`subscriptionManaged`) are
 * ever suspended: legacy suppliers loaded by the admin CLI have no periods.
 * Reconciles of one supplier are serialized with an advisory lock, so the
 * worker and the API cannot undo each other.
 */
export class SubscriptionLifecycleService {
  private readonly clock: Clock;
  private readonly logger: LoggerPort;

  constructor(private readonly deps: SubscriptionLifecycleDeps) {
    this.clock = deps.clock ?? systemClock;
    this.logger = deps.logger ?? noopLogger;
  }

  /** Applies the state the periods dictate at `now`. */
  async reconcileSupplier(
    supplierId: string,
    now: Date = this.clock.now(),
  ): Promise<ReconcileOutcome> {
    return this.deps.store.withLock(
      `subscription.supplier:${supplierId}`,
      async () => {
        const supplier = await this.deps.prisma.supplier.findUnique({
          where: { id: supplierId },
          select: { status: true, subscriptionManaged: true },
        });
        if (!supplier?.subscriptionManaged) return 'unchanged';
        const periods = await this.deps.prisma.subscriptionPeriod.findMany({
          where: { supplierId },
          select: { startsAt: true, endsAt: true },
        });
        const subscribed = isSubscribed(periods, now);

        if (subscribed && supplier.status === 'SUSPENDED') {
          const { sourceIds } =
            await this.deps.suspension.reactivate(supplierId);
          for (const sourceId of sourceIds) {
            await this.deps.reconciliation.requestFullSync(
              sourceId,
              'SUBSCRIPTION_REACTIVATED',
            );
          }
          await this.safeAudit({
            action: 'subscription.reactivated',
            result: 'success',
            targetType: 'supplier',
            targetId: supplierId,
            metadata: { sourcesReactivated: sourceIds.length },
          });
          return 'reactivated';
        }
        if (!subscribed && supplier.status === 'ACTIVE') {
          const { publicationsMarked } =
            await this.deps.suspension.suspend(supplierId);
          await this.safeAudit({
            action: 'subscription.expired',
            result: 'success',
            targetType: 'supplier',
            targetId: supplierId,
            metadata: { publicationsMarked },
          });
          return 'suspended';
        }
        return 'unchanged';
      },
    );
  }

  /** Expiry, reactivation and reminders for every managed supplier. */
  async sweep(now: Date = this.clock.now()): Promise<SweepResult> {
    const suppliers = await this.deps.prisma.supplier.findMany({
      where: { subscriptionManaged: true },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    const result: SweepResult = {
      suppliersChecked: suppliers.length,
      suspended: 0,
      reactivated: 0,
      remindersSent: 0,
    };
    for (const { id } of suppliers) {
      // One failing supplier must not stop the others: log the class only.
      try {
        const outcome = await this.reconcileSupplier(id, now);
        if (outcome === 'suspended') result.suspended += 1;
        if (outcome === 'reactivated') result.reactivated += 1;
        result.remindersSent += await this.remind(id, now);
      } catch (error) {
        this.logger.error(
          {
            supplierId: id,
            errorCode: error instanceof Error ? error.name : 'UnknownError',
          },
          'subscription sweep failed for a supplier',
        );
      }
    }
    return result;
  }

  /**
   * Warns the OWNERs when the coverage in force ends within 14 and then 3
   * days. A threshold is claimed by inserting its row (primary key), so it is
   * never sent twice for the same period even with concurrent sweeps; if
   * thresholds were skipped (a period registered late) one email covers them.
   * Returns the number of emails sent.
   */
  async remind(
    supplierId: string,
    now: Date = this.clock.now(),
  ): Promise<number> {
    const periods = await this.deps.prisma.subscriptionPeriod.findMany({
      where: { supplierId },
      select: { id: true, startsAt: true, endsAt: true },
    });
    const end = coverageEnd(periods, now);
    if (!end) return 0;
    // The period that closes the coverage owns the reminder.
    const last = periods.find((p) => p.endsAt.getTime() === end.getTime());
    if (!last) return 0;
    const crossed = crossedThresholds(end, now);
    if (crossed.length === 0) return 0;

    const claimed: number[] = [];
    for (const thresholdDays of crossed) {
      try {
        await this.deps.prisma.subscriptionReminder.create({
          data: { periodId: last.id, thresholdDays, sentAt: now },
        });
        claimed.push(thresholdDays);
      } catch (error) {
        if (!(
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        )) {
          throw error;
        }
      }
    }
    if (claimed.length === 0) return 0;

    const supplier = await this.deps.prisma.supplier.findUniqueOrThrow({
      where: { id: supplierId },
      select: { name: true },
    });
    const owners = await this.deps.prisma.supplierMembership.findMany({
      where: { supplierId, role: 'OWNER' },
      select: { user: { select: { email: true, emailVerified: true } } },
    });
    const message = subscriptionReminderMail({
      supplierName: supplier.name,
      endsAt: end,
      daysLeft: Math.max(
        1,
        Math.ceil((end.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)),
      ),
    });
    let sent = 0;
    for (const owner of owners) {
      if (!owner.user.emailVerified) continue;
      try {
        await this.deps.mailer.send({ to: owner.user.email, ...message });
        sent += 1;
      } catch (error) {
        this.logger.error(
          {
            supplierId,
            errorCode: error instanceof Error ? error.name : 'UnknownError',
          },
          'subscription reminder delivery failed',
        );
      }
    }
    if (sent === 0 && owners.length > 0) {
      // Nothing was delivered: release the claim so the next sweep retries.
      await this.deps.prisma.subscriptionReminder.deleteMany({
        where: { periodId: last.id, thresholdDays: { in: claimed } },
      });
      return 0;
    }
    await this.safeAudit({
      action: 'subscription.reminder_sent',
      result: 'success',
      targetType: 'supplier',
      targetId: supplierId,
      metadata: { thresholdDays: claimed, recipients: sent },
    });
    return sent;
  }

  private async safeAudit(
    event: Parameters<AuditLog['record']>[0],
  ): Promise<void> {
    try {
      await this.deps.audit.record(event);
    } catch (error) {
      this.logger.error(
        { errorCode: error instanceof Error ? error.name : 'UnknownError' },
        'failed to record audit event',
      );
    }
  }
}
