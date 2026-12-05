import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import { readStoredSearch } from '@dentsupply/comparison';
import { PRISMA } from '../../database.module.js';
import {
  variantChoiceNotNeeded,
  variantNotInResults,
} from '../http/comparison-errors.js';
import { lockOwnedList } from '../../lists/application/lists.service.js';

interface ChoiceRow {
  id: string;
  itemId: string;
  variantId: string;
  chosenAt: Date;
}

/**
 * HU-044/HU-046: when the stored search of an item brings several catalog
 * variants, the owner chooses which ones are acceptable. The choice has the
 * lifecycle of an approval: it belongs to ONE item of ONE version, applies to
 * every later comparison, survives a search refresh (a chosen variant that no
 * longer appears has no effect and is reported), never moves to a new version
 * and never touches the catalog. Every change is audited.
 */
@Injectable()
export class VariantChoicesService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** Items that need (or have) a variant choice, with what is chosen. */
  async list(ownerId: string, listId: string, number: number) {
    const version = await this.prisma.productListVersion.findFirst({
      where: { listId, number, list: { ownerId } },
      include: {
        items: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            position: true,
            description: true,
            searchStatus: true,
            search: true,
          },
        },
      },
    });
    if (!version) throw new NotFoundException();
    const choices = await this.prisma.comparisonVariantChoice.findMany({
      where: { versionId: version.id, ownerId },
      orderBy: [{ chosenAt: 'asc' }, { id: 'asc' }],
    });
    const items = [];
    for (const item of version.items) {
      const variants = readStoredSearch(item).variants;
      const own = choices.filter((c) => c.itemId === item.id);
      if (variants.length <= 1 && own.length === 0) continue;
      const present = new Set(variants.map((v) => v.variantId));
      const chosen = new Set(own.map((c) => c.variantId));
      const effective = own.filter((c) => present.has(c.variantId));
      items.push({
        itemId: item.id,
        position: item.position,
        description: item.description,
        // HU-044: one variant needs no choice.
        choiceRequired: variants.length > 1 && effective.length === 0,
        variants: variants.map((v) => ({
          variantId: v.variantId,
          name: v.name,
          chosen: variants.length > 1 && chosen.has(v.variantId),
        })),
        choices: own.map((c) => this.view(c, present.has(c.variantId))),
      });
    }
    return { items };
  }

  /** Replaces the set of accepted variants of one item. */
  async set(
    ownerId: string,
    listId: string,
    number: number,
    itemId: string,
    variantIds: string[],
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
      const variants = readStoredSearch(item).variants;
      if (variants.length <= 1) throw variantChoiceNotNeeded();
      const present = new Set(variants.map((v) => v.variantId));
      const wanted = [...new Set(variantIds)];
      if (wanted.some((id) => !present.has(id))) throw variantNotInResults();

      const existing = await tx.comparisonVariantChoice.findMany({
        where: { itemId },
      });
      const keep = new Set(wanted);
      const removed = existing.filter((c) => !keep.has(c.variantId));
      const known = new Set(existing.map((c) => c.variantId));
      const added = wanted.filter((id) => !known.has(id));
      if (removed.length > 0) {
        await tx.comparisonVariantChoice.deleteMany({
          where: { id: { in: removed.map((c) => c.id) } },
        });
      }
      for (const variantId of added) {
        await tx.comparisonVariantChoice.create({
          data: { ownerId, versionId: item.versionId, itemId, variantId },
        });
      }
      if (removed.length > 0 || added.length > 0) {
        await tx.auditEvent.create({
          data: {
            actorUserId: ownerId,
            action: 'comparison.variant_choice.changed',
            result: 'success',
            targetType: 'product_list_version_item',
            targetId: itemId,
            metadata: {
              versionId: item.versionId,
              itemId,
              before: existing.map((c) => c.variantId).sort(),
              after: [...wanted].sort(),
            },
          },
        });
      }
      const rows = await tx.comparisonVariantChoice.findMany({
        where: { itemId },
        orderBy: [{ chosenAt: 'asc' }, { id: 'asc' }],
      });
      return {
        choices: rows.map((c) => this.view(c, present.has(c.variantId))),
      };
    });
  }

  /** Withdraws every accepted variant of one item: it must be chosen again. */
  async clear(
    ownerId: string,
    listId: string,
    number: number,
    itemId: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockOwnedList(tx, ownerId, listId);
      const rows = await tx.comparisonVariantChoice.findMany({
        where: { itemId, ownerId, version: { listId, number } },
      });
      if (rows.length === 0) throw new NotFoundException();
      await tx.comparisonVariantChoice.deleteMany({
        where: { id: { in: rows.map((c) => c.id) } },
      });
      await tx.auditEvent.create({
        data: {
          actorUserId: ownerId,
          action: 'comparison.variant_choice.cleared',
          result: 'success',
          targetType: 'product_list_version_item',
          targetId: itemId,
          metadata: {
            versionId: rows[0]?.versionId,
            itemId,
            before: rows.map((c) => c.variantId).sort(),
            after: [],
          },
        },
      });
    });
  }

  private view(c: ChoiceRow, available: boolean) {
    return {
      id: c.id,
      itemId: c.itemId,
      variantId: c.variantId,
      chosenAt: c.chosenAt.toISOString(),
      // HU-044: "elegida, ya no disponible": no effect while it is gone.
      available,
    };
  }
}
