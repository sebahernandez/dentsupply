import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import { approvalLevelOf, readStoredSearch } from '@dentsupply/comparison';
import { PRISMA } from '../../database.module.js';
import {
  alternativeConfirmationRequired,
  offerAlreadyEligible,
  offerNotInResults,
} from '../http/comparison-errors.js';
import { lockOwnedList } from '../../lists/application/lists.service.js';

/**
 * HU-046: the owner approves an offer that is not EXACT for ONE item of ONE
 * confirmed version. An approval changes nothing in the catalog, in other
 * versions or for other users; it only lets that offer take part in the next
 * comparisons of this version. Every approval and revocation is audited.
 */
@Injectable()
export class ApprovalsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** Approvals of a version, flagging the ones whose offer is gone. */
  async list(ownerId: string, listId: string, number: number) {
    const version = await this.prisma.productListVersion.findFirst({
      where: { listId, number, list: { ownerId } },
      include: {
        items: {
          select: {
            id: true,
            position: true,
            searchStatus: true,
            search: true,
          },
        },
      },
    });
    if (!version) throw new NotFoundException();
    const approvals = await this.prisma.comparisonApproval.findMany({
      where: { versionId: version.id, ownerId },
      orderBy: [{ approvedAt: 'asc' }, { id: 'asc' }],
    });
    const present = new Map(
      version.items.map((item) => [
        item.id,
        new Set(readStoredSearch(item).offers.map((o) => o.publicationId)),
      ]),
    );
    return {
      approvals: approvals.map((a) => ({
        id: a.id,
        itemId: a.itemId,
        publicationId: a.publicationId,
        level: a.level,
        approvedAt: a.approvedAt.toISOString(),
        // HU-046: "aprobada, ya no disponible": no effect and not compared.
        available: present.get(a.itemId)?.has(a.publicationId) ?? false,
      })),
    };
  }

  async approve(
    ownerId: string,
    listId: string,
    number: number,
    itemId: string,
    publicationId: string,
    confirmNotEquivalent: boolean,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await lockOwnedList(tx, ownerId, listId);
      const item = await tx.productListVersionItem.findFirst({
        where: { id: itemId, version: { listId, number } },
        select: {
          id: true,
          versionId: true,
          searchStatus: true,
          search: true,
        },
      });
      if (!item) throw new NotFoundException();
      const offer = readStoredSearch(item).offers.find(
        (o) => o.publicationId === publicationId,
      );
      if (!offer) throw offerNotInResults();
      if (offer.level === 'EXACT') throw offerAlreadyEligible();
      if (offer.level === 'ALTERNATIVE' && !confirmNotEquivalent) {
        throw alternativeConfirmationRequired();
      }
      const level = approvalLevelOf(offer.level);
      const existing = await tx.comparisonApproval.findUnique({
        where: { itemId_publicationId: { itemId, publicationId } },
      });
      if (existing) return this.view(existing, true);
      const approval = await tx.comparisonApproval.create({
        data: {
          ownerId,
          versionId: item.versionId,
          itemId,
          publicationId,
          level,
        },
      });
      await tx.auditEvent.create({
        data: {
          actorUserId: ownerId,
          action: 'comparison.approval.approved',
          result: 'success',
          targetType: 'comparison_approval',
          targetId: approval.id,
          metadata: {
            versionId: item.versionId,
            itemId,
            publicationId,
            level,
          },
        },
      });
      return this.view(approval, true);
    });
  }

  async revoke(
    ownerId: string,
    listId: string,
    number: number,
    itemId: string,
    publicationId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockOwnedList(tx, ownerId, listId);
      const approval = await tx.comparisonApproval.findFirst({
        where: {
          itemId,
          publicationId,
          ownerId,
          version: { listId, number },
        },
      });
      if (!approval) throw new NotFoundException();
      await tx.comparisonApproval.delete({ where: { id: approval.id } });
      await tx.auditEvent.create({
        data: {
          actorUserId: ownerId,
          action: 'comparison.approval.revoked',
          result: 'success',
          targetType: 'comparison_approval',
          targetId: approval.id,
          metadata: {
            versionId: approval.versionId,
            itemId,
            publicationId,
            level: approval.level,
          },
        },
      });
    });
  }

  private view(
    a: {
      id: string;
      itemId: string;
      publicationId: string;
      level: string;
      approvedAt: Date;
    },
    available: boolean,
  ) {
    return {
      approval: {
        id: a.id,
        itemId: a.itemId,
        publicationId: a.publicationId,
        level: a.level,
        approvedAt: a.approvedAt.toISOString(),
        available,
      },
    };
  }
}
