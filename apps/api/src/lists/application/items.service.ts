import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@dentsupply/db';
import {
  ItemValidationError,
  applyEdit,
  confirmReasonAsCorrect,
  contentOf,
  isReviewReasonCode,
  reasonsOf,
  restoreOriginal,
  snapshotFromJson,
  toJson,
  type ItemContent,
  type ItemPatch,
  type StoredItem,
} from '@dentsupply/ingestion';
import { apiError } from '../../identity/http/api-error.js';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import { PRISMA } from '../../database.module.js';
import { HttpStatus } from '@nestjs/common';
import {
  itemChanged,
  listNotEditable,
  noOriginal,
  reasonNotOpen,
} from '../http/list-errors.js';
import { itemView } from './list-views.js';
import { lockOwnedList } from './lists.service.js';

type Tx = Prisma.TransactionClient;

const EMPTY_CONTENT: ItemContent = {
  description: '',
  quantity: null,
  unit: null,
  brand: null,
  code: null,
  presentation: {
    packType: null,
    unitsPerPack: null,
    unitType: null,
    contentPerUnit: null,
    contentUnit: null,
  },
};

const fieldErrors = (error: ItemValidationError) =>
  apiError(
    HttpStatus.BAD_REQUEST,
    'VALIDATION_FAILED',
    'La solicitud contiene datos inválidos',
    {
      fields: Object.fromEntries(
        Object.entries(error.fields).map(([field, message]) => [
          field,
          [{ rule: 'invalid', message }],
        ]),
      ),
    },
  );

/**
 * Editing the working draft (HU-020, HU-023). Every operation locks the
 * owner's list row, so edits, reprocessing and confirmation never interleave,
 * and every item change is checked against the item's version (two tabs).
 */
@Injectable()
export class ItemsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private async editable<T>(
    ownerId: string,
    listId: string,
    work: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      const list = await lockOwnedList(tx, ownerId, listId);
      if (list.status !== 'READY_FOR_REVIEW' && list.status !== 'FAILED') {
        throw listNotEditable(list.status);
      }
      const result = await work(tx);
      await tx.productList.update({
        where: { id: listId },
        data: { updatedAt: this.clock.now() },
      });
      return result;
    });
  }

  private async load(tx: Tx, listId: string, itemId: string) {
    const row = await tx.productListItem.findFirst({
      where: { id: itemId, listId },
    });
    if (!row) throw new NotFoundException();
    return row;
  }

  private checkVersion(row: StoredItem, expected: number | undefined) {
    if (expected !== undefined && row.version !== expected) {
      throw itemChanged(itemView(row));
    }
  }

  /** HU-020: an item added by hand has no origin evidence. */
  async add(ownerId: string, listId: string, patch: ItemPatch) {
    return this.editable(ownerId, listId, async (tx) => {
      let edit;
      try {
        edit = applyEdit(EMPTY_CONTENT, [], patch);
      } catch (error) {
        if (error instanceof ItemValidationError) throw fieldErrors(error);
        throw error;
      }
      const last = await tx.productListItem.aggregate({
        where: { listId },
        _max: { position: true },
      });
      const row = await tx.productListItem.create({
        data: {
          listId,
          position: (last._max.position ?? 0) + 1,
          source: 'MANUAL',
          description: edit.content.description,
          quantity: edit.content.quantity,
          unit: edit.content.unit,
          brand: edit.content.brand,
          code: edit.content.code,
          presentation: toJson(edit.content.presentation),
          reasons: toJson([]),
          updatedAt: this.clock.now(),
        },
      });
      return { item: itemView(row) };
    });
  }

  async update(
    ownerId: string,
    listId: string,
    itemId: string,
    version: number,
    patch: ItemPatch,
  ) {
    return this.editable(ownerId, listId, async (tx) => {
      const row = await this.load(tx, listId, itemId);
      this.checkVersion(row, version);
      let edit;
      try {
        edit = applyEdit(contentOf(row), reasonsOf(row), patch);
      } catch (error) {
        if (error instanceof ItemValidationError) throw fieldErrors(error);
        throw error;
      }
      if (!edit.changed) return { item: itemView(row) };
      return {
        item: await this.save(tx, row, edit.content, edit.reasons),
      };
    });
  }

  private async save(
    tx: Tx,
    row: StoredItem & { id: string },
    content: ItemContent,
    reasons: ReturnType<typeof reasonsOf>,
    extra: Prisma.ProductListItemUpdateInput = {},
  ) {
    const updated = await tx.productListItem.update({
      where: { id: row.id },
      data: {
        description: content.description,
        quantity: content.quantity,
        unit: content.unit,
        brand: content.brand,
        code: content.code,
        presentation: toJson(content.presentation),
        reasons: toJson(reasons),
        version: { increment: 1 },
        updatedAt: this.clock.now(),
        ...extra,
      },
    });
    return itemView(updated);
  }

  /** Soft delete: reversible while the list is a draft. */
  async remove(
    ownerId: string,
    listId: string,
    itemId: string,
    version?: number,
  ) {
    return this.editable(ownerId, listId, async (tx) => {
      const row = await this.load(tx, listId, itemId);
      this.checkVersion(row, version);
      if (row.deletedAt) return { item: itemView(row) };
      const updated = await tx.productListItem.update({
        where: { id: row.id },
        data: {
          deletedAt: this.clock.now(),
          version: { increment: 1 },
          updatedAt: this.clock.now(),
        },
      });
      return { item: itemView(updated) };
    });
  }

  async restore(
    ownerId: string,
    listId: string,
    itemId: string,
    version?: number,
  ) {
    return this.editable(ownerId, listId, async (tx) => {
      const row = await this.load(tx, listId, itemId);
      this.checkVersion(row, version);
      if (!row.deletedAt) return { item: itemView(row) };
      const updated = await tx.productListItem.update({
        where: { id: row.id },
        data: {
          deletedAt: null,
          version: { increment: 1 },
          updatedAt: this.clock.now(),
        },
      });
      return { item: itemView(updated) };
    });
  }

  /** "Volver al original": values and review reasons of the extraction. */
  async revert(
    ownerId: string,
    listId: string,
    itemId: string,
    version?: number,
  ) {
    return this.editable(ownerId, listId, async (tx) => {
      const row = await this.load(tx, listId, itemId);
      this.checkVersion(row, version);
      const snapshot = snapshotFromJson(row.extracted);
      if (!snapshot) throw noOriginal();
      const restored = restoreOriginal(snapshot);
      return {
        item: await this.save(tx, row, restored.content, restored.reasons),
      };
    });
  }

  /** "Es correcto así": closes one reason without touching the item. */
  async confirmReason(
    ownerId: string,
    listId: string,
    itemId: string,
    code: string,
    version?: number,
  ) {
    return this.editable(ownerId, listId, async (tx) => {
      const row = await this.load(tx, listId, itemId);
      this.checkVersion(row, version);
      if (!isReviewReasonCode(code)) throw new NotFoundException();
      const reasons = confirmReasonAsCorrect(reasonsOf(row), code);
      if (!reasons) throw reasonNotOpen();
      return { item: await this.save(tx, row, contentOf(row), reasons) };
    });
  }

  /** HU-023: the owner dismisses the notice of an unreadable part. */
  async resolveWarning(ownerId: string, listId: string, warningId: string) {
    return this.editable(ownerId, listId, async (tx) => {
      const updated = await tx.productListWarning.updateMany({
        where: { id: warningId, listId },
        data: { resolvedAt: this.clock.now() },
      });
      if (updated.count === 0) throw new NotFoundException();
      return { resolved: true };
    });
  }
}
