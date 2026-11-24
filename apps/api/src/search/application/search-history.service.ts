import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import type { SearchFilters } from '../domain/query.js';

const HISTORY_PAGE_SIZE = 50;

export interface HistoryEntryView {
  id: string;
  queryText: string;
  filters: SearchFilters;
  resultCount: number;
  createdAt: string;
}

/**
 * The private search history (HU-003). Every method takes the owner's id and
 * filters by it, so another user's entry is simply "not found".
 */
@Injectable()
export class SearchHistoryService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async record(
    userId: string,
    queryText: string,
    filters: SearchFilters | undefined,
    resultCount: number,
  ): Promise<HistoryEntryView> {
    const row = await this.prisma.searchHistoryEntry.create({
      data: {
        userId,
        queryText,
        filters: (filters ?? {}) as Prisma.InputJsonValue,
        resultCount,
      },
    });
    return this.view(row);
  }

  async list(
    userId: string,
    page: number,
  ): Promise<{
    entries: HistoryEntryView[];
    page: number;
    pageSize: number;
    total: number;
  }> {
    const [rows, total] = await Promise.all([
      this.prisma.searchHistoryEntry.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * HISTORY_PAGE_SIZE,
        take: HISTORY_PAGE_SIZE,
      }),
      this.prisma.searchHistoryEntry.count({ where: { userId } }),
    ]);
    return {
      entries: rows.map((row) => this.view(row)),
      page,
      pageSize: HISTORY_PAGE_SIZE,
      total,
    };
  }

  async find(userId: string, id: string): Promise<HistoryEntryView | null> {
    const row = await this.prisma.searchHistoryEntry.findFirst({
      where: { id, userId },
    });
    return row ? this.view(row) : null;
  }

  /** Permanent. Returns false when the entry is not the caller's (or absent). */
  async remove(userId: string, id: string): Promise<boolean> {
    const deleted = await this.prisma.searchHistoryEntry.deleteMany({
      where: { id, userId },
    });
    return deleted.count === 1;
  }

  async removeAll(userId: string): Promise<void> {
    await this.prisma.searchHistoryEntry.deleteMany({ where: { userId } });
  }

  private view(row: {
    id: string;
    queryText: string;
    filters: Prisma.JsonValue;
    resultCount: number;
    createdAt: Date;
  }): HistoryEntryView {
    return {
      id: row.id,
      queryText: row.queryText,
      filters: row.filters as SearchFilters,
      resultCount: row.resultCount,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
