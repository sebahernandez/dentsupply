import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import type { SearchFilters } from '../domain/query.js';

export interface PendingView {
  queryText: string;
  filters: SearchFilters;
  expiresAt: string;
}

export interface ClaimedPending {
  visitorId: string;
  queryText: string;
  filters: SearchFilters;
  createdAt: Date;
  expiresAt: Date;
}

/**
 * Pending queries (HU-002): at most one per visitor cookie, valid for 24
 * hours, never executed on their own. An expired one is deleted the moment it
 * is looked at (the worker sweeps the rest).
 */
@Injectable()
export class PendingSearchService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** The pending query to offer, or null (none, expired or already used). */
  async offer(visitorId: string): Promise<PendingView | null> {
    const row = await this.prisma.pendingSearch.findUnique({
      where: { visitorId },
    });
    if (!row) return null;
    if (row.expiresAt <= this.clock.now()) {
      await this.prisma.pendingSearch.deleteMany({ where: { id: row.id } });
      return null;
    }
    return {
      queryText: row.queryText,
      filters: row.filters as SearchFilters,
      expiresAt: row.expiresAt.toISOString(),
    };
  }

  /**
   * Takes the pending query for execution. The delete is the claim: of two
   * concurrent accepts exactly one gets the row.
   */
  async claim(visitorId: string): Promise<ClaimedPending | null> {
    const row = await this.prisma.pendingSearch.findUnique({
      where: { visitorId },
    });
    if (!row) return null;
    const deleted = await this.prisma.pendingSearch.deleteMany({
      where: { id: row.id },
    });
    if (deleted.count !== 1 || row.expiresAt <= this.clock.now()) return null;
    return {
      visitorId,
      queryText: row.queryText,
      filters: row.filters as SearchFilters,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
    };
  }

  /** Puts a claimed query back when its execution failed (nothing was used). */
  async restore(claimed: ClaimedPending): Promise<void> {
    await this.prisma.pendingSearch.upsert({
      where: { visitorId: claimed.visitorId },
      create: {
        visitorId: claimed.visitorId,
        queryText: claimed.queryText,
        filters: claimed.filters as Prisma.InputJsonValue,
        createdAt: claimed.createdAt,
        expiresAt: claimed.expiresAt,
      },
      update: {},
    });
  }

  async dismiss(visitorId: string): Promise<void> {
    await this.prisma.pendingSearch.deleteMany({ where: { visitorId } });
  }
}
