import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@dentsupply/db';
import {
  staffNotificationMail,
  type StaffNotificationReason,
} from '../subscriptions/staff-mail.js';
import type { SubscriptionMailer } from '../subscriptions/subscription-mail.js';
import type { PrismaCatalogStore } from '../infrastructure/prisma-catalog-store.js';
import {
  noopLogger,
  systemClock,
  type AuditLog,
  type Clock,
  type LoggerPort,
} from './ports.js';

/** At most one notification per source and reason in this window (HU-036). */
export const STAFF_NOTIFICATION_WINDOW_MS = 24 * 3_600_000;

export interface NotifyResult {
  /** True when an email was delivered to at least one administrator. */
  sent: boolean;
  /** Another notification for the same source and reason is still recent. */
  deduplicated: boolean;
  recipients: number;
  referenceCode: string | null;
}

export interface StaffNotificationDeps {
  prisma: PrismaClient;
  store: PrismaCatalogStore;
  mailer: SubscriptionMailer;
  audit: AuditLog;
  clock?: Clock;
  logger?: LoggerPort;
}

/**
 * Emails the PLATFORM_ADMIN users about an event of a source (HU-036), at most
 * once per (source, reason) every 24 hours. The limit is database-backed
 * (one row per notification) and the check-and-claim runs under an advisory
 * lock, so concurrent workers never send two.
 */
export class StaffNotificationService {
  private readonly clock: Clock;
  private readonly logger: LoggerPort;

  constructor(private readonly deps: StaffNotificationDeps) {
    this.clock = deps.clock ?? systemClock;
    this.logger = deps.logger ?? noopLogger;
  }

  async notify(input: {
    sourceId: string;
    reason: StaffNotificationReason;
  }): Promise<NotifyResult> {
    return this.deps.store.withLock(
      `staff-notification:${input.sourceId}:${input.reason}`,
      () => this.notifyLocked(input),
    );
  }

  private async notifyLocked(input: {
    sourceId: string;
    reason: StaffNotificationReason;
  }): Promise<NotifyResult> {
    const { prisma } = this.deps;
    const now = this.clock.now();
    const recent = await prisma.staffNotification.findFirst({
      where: {
        sourceId: input.sourceId,
        reason: input.reason,
        sentAt: { gt: new Date(now.getTime() - STAFF_NOTIFICATION_WINDOW_MS) },
      },
      select: { referenceCode: true },
    });
    if (recent) {
      return {
        sent: false,
        deduplicated: true,
        recipients: 0,
        referenceCode: recent.referenceCode,
      };
    }
    const source = await prisma.source.findUnique({
      where: { id: input.sourceId },
      select: { name: true, supplier: { select: { name: true } } },
    });
    if (!source) {
      return {
        sent: false,
        deduplicated: false,
        recipients: 0,
        referenceCode: null,
      };
    }
    const admins = await prisma.platformRoleAssignment.findMany({
      where: { role: 'PLATFORM_ADMIN', user: { emailVerified: true } },
      select: { user: { select: { email: true } } },
      orderBy: { grantedAt: 'asc' },
    });
    const referenceCode = `DS-${randomBytes(4).toString('hex').toUpperCase()}`;
    // Claimed before sending: a concurrent worker (blocked on the lock) then
    // sees it and does not send again.
    const claim = await prisma.staffNotification.create({
      data: {
        sourceId: input.sourceId,
        reason: input.reason,
        referenceCode,
        sentAt: now,
        recipients: 0,
      },
      select: { id: true },
    });
    const message = staffNotificationMail({
      sourceName: source.name,
      supplierName: source.supplier.name,
      reason: input.reason,
      referenceCode,
    });
    let delivered = 0;
    for (const admin of admins) {
      try {
        await this.deps.mailer.send({ to: admin.user.email, ...message });
        delivered += 1;
      } catch (error) {
        this.logger.error(
          {
            sourceId: input.sourceId,
            errorCode: error instanceof Error ? error.name : 'UnknownError',
          },
          'staff notification delivery failed',
        );
      }
    }
    if (delivered === 0) {
      // Nobody got it: release the claim so the next event tries again.
      await prisma.staffNotification.delete({ where: { id: claim.id } });
      return {
        sent: false,
        deduplicated: false,
        recipients: 0,
        referenceCode: null,
      };
    }
    await prisma.staffNotification.update({
      where: { id: claim.id },
      data: { recipients: delivered },
    });
    try {
      await this.deps.audit.record({
        action: 'staff.notified',
        result: 'success',
        targetType: 'source',
        targetId: input.sourceId,
        metadata: {
          reason: input.reason,
          referenceCode,
          recipients: delivered,
        },
      });
    } catch {
      // The notification already went out; an audit hiccup must not undo it.
    }
    return {
      sent: true,
      deduplicated: false,
      recipients: delivered,
      referenceCode,
    };
  }
}
