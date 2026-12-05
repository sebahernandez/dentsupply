import { Prisma, type PrismaClient } from '@dentsupply/db';
import type { AuditEvent, AuditLog } from '../application/ports.js';
import { sanitizeAuditMetadata } from '../domain/audit-policy.js';

/** Writes catalog audit events to the shared audit_events table. */
export class PrismaAuditLog implements AuditLog {
  constructor(private readonly prisma: PrismaClient) {}

  async record(event: AuditEvent): Promise<void> {
    await this.prisma.auditEvent.create({
      data: {
        actorUserId: event.actorUserId ?? null,
        action: event.action,
        result: event.result,
        targetType: event.targetType ?? null,
        targetId: event.targetId ?? null,
        metadata: sanitizeAuditMetadata(
          event.metadata,
        ) as Prisma.InputJsonObject,
      },
    });
  }
}
