import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../../database.module.js';
import type {
  AuditEventInput,
  AuditPort,
} from '../../application/ports/audit.port.js';

/** Keys that can carry secrets; they are dropped whatever their value. */
const FORBIDDEN_KEY = /pass|token|secret|cookie|authorization|url|link/i;
const MAX_STRING = 200;

/** Defense in depth: strips secret-looking keys and bounds value sizes. */
export function sanitizeAuditMetadata(
  metadata: Record<string, unknown> | undefined,
): Prisma.InputJsonObject {
  const clean = (
    value: unknown,
    depth: number,
  ): Prisma.InputJsonValue | null => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'string') return value.slice(0, MAX_STRING);
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    if (depth >= 3) return null;
    if (Array.isArray(value)) {
      return value.slice(0, 20).map((item) => clean(item, depth + 1));
    }
    if (typeof value === 'object') {
      const out: Record<string, Prisma.InputJsonValue | null> = {};
      for (const [key, item] of Object.entries(value)) {
        if (FORBIDDEN_KEY.test(key)) continue;
        out[key] = clean(item, depth + 1);
      }
      return out;
    }
    return null;
  };
  const result = clean(metadata ?? {}, 0);
  return (result ?? {}) as Prisma.InputJsonObject;
}

@Injectable()
export class PrismaAudit implements AuditPort {
  private readonly logger = new Logger('Audit');

  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async record(event: AuditEventInput): Promise<void> {
    try {
      await this.prisma.auditEvent.create({
        data: {
          actorUserId: event.actorUserId ?? null,
          action: event.action,
          result: event.result,
          targetType: event.targetType ?? null,
          targetId: event.targetId ?? null,
          metadata: sanitizeAuditMetadata(event.metadata),
        },
      });
    } catch (error) {
      // Auditing must not break the user flow; log only the error class.
      this.logger.error(
        `failed to persist audit event ${event.action}: ${(error as Error).name}`,
      );
    }
  }
}
