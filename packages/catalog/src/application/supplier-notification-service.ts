import type { PrismaClient } from '@dentsupply/db';
import {
  integrationRevokedMail,
  integrationStaffActionMail,
} from '../subscriptions/supplier-mail.js';
import type { SubscriptionMailer } from '../subscriptions/subscription-mail.js';
import { noopLogger, type LoggerPort } from './ports.js';

export interface SupplierNotificationDeps {
  prisma: PrismaClient;
  mailer: SubscriptionMailer;
  logger?: LoggerPort;
}

/** Emails to the people of a supplier about its integrations (HU-032). */
export class SupplierNotificationService {
  private readonly logger: LoggerPort;

  constructor(private readonly deps: SupplierNotificationDeps) {
    this.logger = deps.logger ?? noopLogger;
  }

  /**
   * Tells every OWNER with a verified email that the store rejected the
   * credentials. Called once, when the source moves to REVOKED. A delivery
   * failure is logged (error class only) and never raised.
   */
  async notifyIntegrationRevoked(sourceId: string): Promise<number> {
    const source = await this.deps.prisma.source.findUnique({
      where: { id: sourceId },
      select: {
        name: true,
        kind: true,
        supplierId: true,
        supplier: { select: { name: true } },
      },
    });
    if (!source) return 0;
    const owners = await this.deps.prisma.supplierMembership.findMany({
      where: {
        supplierId: source.supplierId,
        role: 'OWNER',
        user: { emailVerified: true },
      },
      select: { user: { select: { email: true } } },
      orderBy: { joinedAt: 'asc' },
    });
    const message = integrationRevokedMail({
      supplierName: source.supplier.name,
      sourceName: source.name,
      kind: source.kind,
    });
    let delivered = 0;
    for (const owner of owners) {
      try {
        await this.deps.mailer.send({ to: owner.user.email, ...message });
        delivered += 1;
      } catch (error) {
        this.logger.error(
          {
            sourceId,
            errorCode: error instanceof Error ? error.name : 'UnknownError',
          },
          'supplier notification delivery failed',
        );
      }
    }
    return delivered;
  }

  /**
   * HU-058: a PLATFORM_ADMIN paused or revoked the PRIVATE integration of an
   * associate supplier: every OWNER with a verified email hears it, with the
   * reason. Returns how many emails were delivered; a failure is logged (class
   * only) and never raised.
   */
  async notifyStaffAction(
    sourceId: string,
    action: 'PAUSED' | 'REVOKED',
    reason: string,
  ): Promise<number> {
    const source = await this.deps.prisma.source.findUnique({
      where: { id: sourceId },
      select: {
        name: true,
        kind: true,
        supplierId: true,
        isPrivateIntegration: true,
        supplier: { select: { name: true, kind: true } },
      },
    });
    if (
      !source ||
      !source.isPrivateIntegration ||
      source.supplier.kind !== 'ASSOCIATE'
    ) {
      return 0;
    }
    const owners = await this.deps.prisma.supplierMembership.findMany({
      where: {
        supplierId: source.supplierId,
        role: 'OWNER',
        user: { emailVerified: true },
      },
      select: { user: { select: { email: true } } },
      orderBy: { joinedAt: 'asc' },
    });
    const message = integrationStaffActionMail({
      supplierName: source.supplier.name,
      sourceName: source.name,
      kind: source.kind,
      action,
      reason,
    });
    let delivered = 0;
    for (const owner of owners) {
      try {
        await this.deps.mailer.send({ to: owner.user.email, ...message });
        delivered += 1;
      } catch (error) {
        this.logger.error(
          {
            sourceId,
            errorCode: error instanceof Error ? error.name : 'UnknownError',
          },
          'supplier notification delivery failed',
        );
      }
    }
    return delivered;
  }
}
