import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import {
  checkConfirmable,
  reasonsOf,
  queueVersionSearch,
  toJson,
  type StoredItem,
} from '@dentsupply/ingestion';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import { PRISMA } from '../../database.module.js';
import {
  alreadyConfirmed,
  confirmationBlocked,
  listNotReviewable,
  searchInProgress,
} from '../http/list-errors.js';
import { itemView } from './list-views.js';
import { lockOwnedList } from './lists.service.js';

/**
 * Confirmation, immutable versions and the offer search of a confirmed
 * version (HU-021, HU-022). Confirming only freezes the version and queues
 * its offer search; the worker runs it (never for drafts, never into the
 * personal history) and the version exposes its search status for polling.
 */
@Injectable()
export class VersionsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** HU-021: freezes the draft as a new version, then searches its offers. */
  async confirm(ownerId: string, listId: string) {
    const versionId = await this.prisma.$transaction(async (tx) => {
      const list = await lockOwnedList(tx, ownerId, listId);
      if (list.status === 'CONFIRMED') throw alreadyConfirmed();
      if (list.status !== 'READY_FOR_REVIEW') throw listNotReviewable();

      const items = await tx.productListItem.findMany({
        where: { listId },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      });
      const warnings = await tx.productListWarning.findMany({
        where: { listId, resolvedAt: null },
      });
      const block = checkConfirmable(
        items.map((item) => ({
          id: item.id,
          position: item.position,
          description: item.description,
          quantity: item.quantity === null ? null : item.quantity.toFixed(),
          reasons: reasonsOf(item),
          deleted: item.deletedAt !== null,
        })),
        warnings.map((w) => ({ id: w.id, code: w.code, page: w.page })),
      );
      if (block) throw confirmationBlocked(block);

      const active = items.filter((item) => item.deletedAt === null);
      const last = await tx.productListVersion.aggregate({
        where: { listId },
        _max: { number: true },
      });
      const now = this.clock.now();
      const version = await tx.productListVersion.create({
        data: {
          listId,
          number: (last._max.number ?? 0) + 1,
          itemCount: active.length,
          confirmedAt: now,
        },
      });
      await tx.productListVersionItem.createMany({
        data: active.map((item) => ({
          versionId: version.id,
          position: item.position,
          source: item.source,
          description: item.description,
          quantity: item.quantity,
          unit: item.unit,
          brand: item.brand,
          code: item.code,
          presentation: toJson(item.presentation),
          reasons: toJson(item.reasons),
          ...(item.extracted === null
            ? {}
            : { extracted: toJson(item.extracted) }),
          ...(item.evidence === null
            ? {}
            : { evidence: toJson(item.evidence) }),
        })),
      });
      await tx.productList.update({
        where: { id: listId },
        data: { status: 'CONFIRMED', updatedAt: now },
      });
      // Same transaction: the version and its search request exist together.
      await queueVersionSearch(tx, version.id, 'ALL');
      return version.id;
    });

    const version = await this.prisma.productListVersion.findUniqueOrThrow({
      where: { id: versionId },
    });
    return this.getVersion(ownerId, listId, version.number);
  }

  /** HU-022: a draft from the latest confirmed version; one draft at a time. */
  async newVersion(ownerId: string, listId: string) {
    return this.prisma.$transaction(async (tx) => {
      const list = await lockOwnedList(tx, ownerId, listId);
      if (list.status !== 'CONFIRMED') {
        // The existing draft (or a list still processing): take them there.
        return { created: false, listId };
      }
      const latest = await tx.productListVersion.findFirst({
        where: { listId },
        orderBy: { number: 'desc' },
        include: { items: { orderBy: { position: 'asc' } } },
      });
      if (!latest) throw new NotFoundException();
      await tx.productListItem.deleteMany({ where: { listId } });
      await tx.productListWarning.deleteMany({ where: { listId } });
      await tx.productListItem.createMany({
        data: latest.items.map((item) => ({
          listId,
          position: item.position,
          source: item.source,
          description: item.description,
          quantity: item.quantity,
          unit: item.unit,
          brand: item.brand,
          code: item.code,
          presentation: toJson(item.presentation),
          reasons: toJson(item.reasons),
          ...(item.extracted === null
            ? {}
            : { extracted: toJson(item.extracted) }),
          ...(item.evidence === null
            ? {}
            : { evidence: toJson(item.evidence) }),
        })),
      });
      await tx.productList.update({
        where: { id: listId },
        data: { status: 'READY_FOR_REVIEW', updatedAt: this.clock.now() },
      });
      return { created: true, listId };
    });
  }

  async listVersions(ownerId: string, listId: string) {
    const list = await this.prisma.productList.findFirst({
      where: { id: listId, ownerId },
      select: { id: true },
    });
    if (!list) throw new NotFoundException();
    const versions = await this.prisma.productListVersion.findMany({
      where: { listId },
      orderBy: { number: 'desc' },
    });
    return {
      versions: versions.map((v) => ({
        number: v.number,
        itemCount: v.itemCount,
        confirmedAt: v.confirmedAt.toISOString(),
        searchedAt: v.searchedAt?.toISOString() ?? null,
      })),
    };
  }

  /** Read-only view of one version, with its items and search results. */
  async getVersion(ownerId: string, listId: string, number: number) {
    const version = await this.prisma.productListVersion.findFirst({
      where: { listId, number, list: { ownerId } },
      include: { items: { orderBy: { position: 'asc' } } },
    });
    if (!version) throw new NotFoundException();
    return {
      version: {
        number: version.number,
        itemCount: version.itemCount,
        confirmedAt: version.confirmedAt.toISOString(),
        searchedAt: version.searchedAt?.toISOString() ?? null,
        searchStatus: version.searchStatus,
        searchProgress: {
          total: version.items.length,
          done: version.items.filter((i) => i.searchStatus === 'DONE').length,
          failed: version.items.filter((i) => i.searchStatus === 'FAILED')
            .length,
        },
        searchFailureReference: version.searchFailureReference,
        readOnly: true,
        items: version.items.map((item) => ({
          ...itemView({ ...item, deletedAt: null, version: 1 } as StoredItem),
          // PENDING / FAILED mean "not searched": never an empty result. A
          // refresh keeps the previous real results until they are replaced.
          searchStatus: item.searchStatus,
          search: item.search,
          searchedAt: item.searchedAt?.toISOString() ?? null,
        })),
      },
    };
  }

  /**
   * HU-021: search again. When some items are not DONE (failed or pending) only
   * those run again and the rest keep their results; when everything is DONE
   * it searches every item again on today's catalog. The items themselves are
   * never modified.
   */
  async refreshResults(ownerId: string, listId: string, number: number) {
    await this.prisma.$transaction(async (tx) => {
      await lockOwnedList(tx, ownerId, listId);
      const version = await tx.productListVersion.findFirst({
        where: { listId, number },
        select: { id: true, searchStatus: true },
      });
      if (!version) throw new NotFoundException();
      if (
        version.searchStatus === 'PENDING' ||
        version.searchStatus === 'RUNNING'
      ) {
        throw searchInProgress();
      }
      const unfinished = await tx.productListVersionItem.count({
        where: { versionId: version.id, searchStatus: { not: 'DONE' } },
      });
      await queueVersionSearch(
        tx,
        version.id,
        unfinished > 0 ? 'UNFINISHED' : 'ALL',
      );
    });
    return this.getVersion(ownerId, listId, number);
  }
}
