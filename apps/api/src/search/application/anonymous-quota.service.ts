import { Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import type { SearchFilters } from '../domain/query.js';
import {
  ANONYMOUS_QUOTA,
  NETWORK_CAP,
  NETWORK_WINDOW_MS,
  PENDING_TTL_MS,
} from '../search.config.js';

export interface QuotaView {
  limit: number;
  remaining: number;
}

export interface QuotaPeek {
  /** Remaining valid searches (0 when the network cap is reached). */
  remaining: number;
  /** The visitor already paid for this exact search. */
  repeated: boolean;
  /** A new search would be refused (quota spent or network capped). */
  blocked: boolean;
}

export type ConsumeOutcome =
  | { outcome: 'consumed'; remaining: number }
  | { outcome: 'repeated'; remaining: number }
  | { outcome: 'blocked'; remaining: number };

/**
 * The anonymous quota (HU-001). State lives only in the database: a counter
 * per visitor that is never decremented or reset, the fingerprints of the
 * searches already paid for, and one row per consumed search keyed by the
 * HMAC of the network (IPv4 address or IPv6 /64).
 *
 * Atomicity: `consume` runs in ONE transaction that locks the visitor row
 * (`FOR UPDATE`) and then a transaction-scoped advisory lock on the IP hash,
 * always in that order. Concurrent consumers of the same visitor or network
 * therefore run one after another and each re-reads the counters it decides
 * on, so the quota and the network cap can never be exceeded.
 */
@Injectable()
export class AnonymousQuotaService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private windowStart(now: Date): Date {
    return new Date(now.getTime() - NETWORK_WINDOW_MS);
  }

  /** Read-only look, used to refuse early and to report the remaining quota. */
  async peek(
    visitorId: string,
    ipHash: string,
    fingerprint: string | null,
  ): Promise<QuotaPeek> {
    const now = this.clock.now();
    const [visitor, repeated, networkCount] = await Promise.all([
      this.prisma.anonymousVisitor.findUnique({ where: { id: visitorId } }),
      fingerprint === null
        ? Promise.resolve(null)
        : this.prisma.anonymousSearchFingerprint.findUnique({
            where: { visitorId_fingerprint: { visitorId, fingerprint } },
          }),
      this.prisma.anonymousIpSearch.count({
        where: { ipHash, createdAt: { gt: this.windowStart(now) } },
      }),
    ]);
    const consumed = visitor?.consumedCount ?? 0;
    const networkBlocked = networkCount >= NETWORK_CAP;
    const remaining = networkBlocked
      ? 0
      : Math.max(0, ANONYMOUS_QUOTA - consumed);
    return {
      remaining,
      repeated: repeated !== null,
      blocked: repeated === null && remaining === 0,
    };
  }

  /** Consumes one search of the quota if, and only if, it is still allowed. */
  async consume(
    visitorId: string,
    ipHash: string,
    fingerprint: string,
  ): Promise<ConsumeOutcome> {
    const now = this.clock.now();
    return this.prisma.$transaction<ConsumeOutcome>(async (tx) => {
      await this.ensureVisitor(tx, visitorId, now);
      const [locked] = await tx.$queryRaw<{ consumedCount: number }[]>(
        Prisma.sql`SELECT "consumedCount" FROM "anonymous_visitors" WHERE "id" = ${visitorId}::uuid FOR UPDATE`,
      );
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${ipHash}, 0))`,
      );
      const consumed = locked?.consumedCount ?? 0;
      const left = Math.max(0, ANONYMOUS_QUOTA - consumed);

      const paid = await tx.anonymousSearchFingerprint.findUnique({
        where: { visitorId_fingerprint: { visitorId, fingerprint } },
      });
      if (paid) return { outcome: 'repeated', remaining: left };

      const networkCount = await tx.anonymousIpSearch.count({
        where: { ipHash, createdAt: { gt: this.windowStart(now) } },
      });
      if (left === 0 || networkCount >= NETWORK_CAP) {
        return { outcome: 'blocked', remaining: 0 };
      }
      await tx.anonymousSearchFingerprint.create({
        data: { visitorId, fingerprint, createdAt: now },
      });
      await tx.anonymousVisitor.update({
        where: { id: visitorId },
        data: { consumedCount: { increment: 1 } },
      });
      await tx.anonymousIpSearch.create({ data: { ipHash, createdAt: now } });
      return {
        outcome: 'consumed',
        remaining: networkCount + 1 >= NETWORK_CAP ? 0 : left - 1,
      };
    });
  }

  /** Keeps the query the visitor could not run, replacing any earlier one. */
  async savePending(
    visitorId: string,
    text: string,
    filters: SearchFilters,
  ): Promise<void> {
    const now = this.clock.now();
    await this.ensureVisitor(this.prisma, visitorId, now);
    const expiresAt = new Date(now.getTime() + PENDING_TTL_MS);
    const data = {
      queryText: text,
      filters: filters as Prisma.InputJsonValue,
      createdAt: now,
      expiresAt,
    };
    await this.prisma.pendingSearch.upsert({
      where: { visitorId },
      create: { visitorId, ...data },
      update: data,
    });
  }

  private async ensureVisitor(
    db: Prisma.TransactionClient | PrismaClient,
    visitorId: string,
    now: Date,
  ): Promise<void> {
    await db.$executeRaw(
      Prisma.sql`INSERT INTO "anonymous_visitors" ("id", "consumedCount", "createdAt") VALUES (${visitorId}::uuid, 0, ${now}) ON CONFLICT ("id") DO NOTHING`,
    );
  }
}
