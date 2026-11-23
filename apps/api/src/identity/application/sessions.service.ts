import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import { apiError } from '../http/api-error.js';
import { AUDIT, type AuditPort } from './ports/audit.port.js';

export interface SessionSummary {
  id: string;
  current: boolean;
  createdAt: Date;
  lastActiveAt: Date;
  expiresAt: Date;
  ipAddress: string | null;
  userAgent: string | null;
}

/** A user's own sessions only: every query is scoped by `userId`. */
@Injectable()
export class SessionsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AUDIT) private readonly audit: AuditPort,
  ) {}

  async list(
    userId: string,
    currentSessionId: string,
  ): Promise<SessionSummary[]> {
    const rows = await this.prisma.session.findMany({
      where: { userId, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      // The token is deliberately not selected: it is the cookie secret.
      select: {
        id: true,
        createdAt: true,
        updatedAt: true,
        expiresAt: true,
        ipAddress: true,
        userAgent: true,
      },
    });
    return rows.map((row) => ({
      id: row.id,
      current: row.id === currentSessionId,
      createdAt: row.createdAt,
      lastActiveAt: row.updatedAt,
      expiresAt: row.expiresAt,
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
    }));
  }

  /** Revokes one of the caller's sessions; foreign ids look nonexistent. */
  async revoke(userId: string, sessionId: string): Promise<void> {
    const { count } = await this.prisma.session.deleteMany({
      where: { id: sessionId, userId },
    });
    if (count === 0) {
      throw apiError(
        HttpStatus.NOT_FOUND,
        'SESSION_NOT_FOUND',
        'La sesión no existe.',
      );
    }
    await this.audit.record({
      actorUserId: userId,
      action: 'session.revoke',
      result: 'success',
      targetType: 'session',
      targetId: sessionId,
    });
  }

  async revokeOthers(
    userId: string,
    currentSessionId: string,
  ): Promise<number> {
    const { count } = await this.prisma.session.deleteMany({
      where: { userId, id: { not: currentSessionId } },
    });
    await this.audit.record({
      actorUserId: userId,
      action: 'session.revoke_others',
      result: 'success',
      targetType: 'user',
      targetId: userId,
      metadata: { revoked: count },
    });
    return count;
  }
}
