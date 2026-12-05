import { randomUUID } from 'node:crypto';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import type { Prisma, PrismaClient } from '@dentsupply/db';
import {
  FORMAT_MIME,
  decimalToString,
  reasonsOf,
  MAX_LIST_NAME_LENGTH,
  SIGNED_URL_TTL_SECONDS,
  TransientIngestionError,
  UploadRejected,
  probePdf,
  queueListForProcessing,
  summarize,
  validatePastedText,
  validateUpload,
  type ObjectStorage,
  type PdfReader,
} from '@dentsupply/ingestion';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import { PRISMA } from '../../database.module.js';
import {
  listNotEditable,
  notFailed,
  processingInProgress,
  reprocessConfirmationRequired,
  storageUnavailable,
  uploadRejected,
} from '../http/list-errors.js';
import { OBJECT_STORAGE, PDF_READER } from '../lists.config.js';
import { itemView, listView, warningView } from './list-views.js';

type Tx = Prisma.TransactionClient;

/** Locks the caller's list row. Someone else's list is simply not found. */
export async function lockOwnedList(
  tx: Tx,
  ownerId: string,
  listId: string,
): Promise<{ id: string; status: string }> {
  const rows = await tx.$queryRaw<{ id: string; status: string }[]>`
    SELECT "id", "status"::text AS "status" FROM "product_lists"
      WHERE "id" = ${listId}::uuid AND "ownerId" = ${ownerId}::uuid
      FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new NotFoundException();
  return row;
}

/** Browsers send UTF-8 names that multer decodes as Latin-1; undo that. */
export function fixFilenameEncoding(name: string): string {
  for (let i = 0; i < name.length; i += 1) {
    if (name.charCodeAt(i) > 0xff) return name;
  }
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes(String.fromCodePoint(0xfffd)) ? name : decoded;
}

const defaultName = (now: Date): string => {
  const date = new Intl.DateTimeFormat('es-CL', {
    timeZone: 'America/Santiago',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
    .format(now)
    .replace(/\//g, '-');
  return `Lista del ${date}`;
};

const baseName = (filename: string): string =>
  fixFilenameEncoding(filename)
    .split(/[\\/]/)
    .pop()!
    .replace(/\p{Cc}/gu, '')
    .trim()
    .slice(0, MAX_LIST_NAME_LENGTH);

@Injectable()
export class ListsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(PDF_READER) private readonly pdf: PdfReader,
    @Inject(CLOCK) private readonly clock: Clock,
    @InjectPinoLogger(ListsService.name) private readonly logger: PinoLogger,
  ) {}

  /** HU-016: validate by content, store privately, queue for processing. */
  async createFromFile(
    ownerId: string,
    file: { originalname: string; buffer: Buffer },
    name?: string,
  ) {
    const filename = fixFilenameEncoding(file.originalname);
    let format;
    try {
      format = await validateUpload(
        { filename, bytes: file.buffer },
        { probePdf: (bytes) => probePdf(this.pdf, bytes) },
      );
    } catch (error) {
      if (error instanceof UploadRejected) throw uploadRejected(error.code);
      throw error;
    }
    return this.store(ownerId, {
      format,
      bytes: file.buffer,
      filename,
      name:
        name?.trim() ||
        baseName(file.originalname) ||
        defaultName(this.clock.now()),
    });
  }

  async createFromText(ownerId: string, text: string, name?: string) {
    try {
      validatePastedText(text);
    } catch (error) {
      if (error instanceof UploadRejected) throw uploadRejected(error.code);
      throw error;
    }
    return this.store(ownerId, {
      format: 'TEXT',
      bytes: new TextEncoder().encode(text),
      filename: null,
      name: name?.trim() || defaultName(this.clock.now()),
    });
  }

  private async store(
    ownerId: string,
    input: {
      format: keyof typeof FORMAT_MIME;
      bytes: Uint8Array;
      filename: string | null;
      name: string;
    },
  ) {
    const id = randomUUID();
    const key = `lists/${ownerId}/${id}/original`;
    try {
      await this.storage.put(key, input.bytes, FORMAT_MIME[input.format]);
    } catch (error) {
      if (error instanceof TransientIngestionError) throw storageUnavailable();
      throw error;
    }
    const now = this.clock.now();
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.productList.create({
          data: {
            id,
            ownerId,
            name: input.name.slice(0, MAX_LIST_NAME_LENGTH),
            status: 'UPLOADED',
            format: input.format,
            originalFilename: input.filename,
            sizeBytes: input.bytes.length,
            storageKey: key,
            createdAt: now,
            updatedAt: now,
          },
        });
        await queueListForProcessing(tx, id, now);
        return tx.productList.findUniqueOrThrow({ where: { id: created.id } });
      });
      return { list: listView(row, { versionCount: 0, latestVersion: null }) };
    } catch (error) {
      await this.storage.delete(key).catch(() => undefined);
      throw error;
    }
  }

  /** "Mis listas" (HU-022): newest modification first. */
  async listMine(ownerId: string) {
    const rows = await this.prisma.productList.findMany({
      where: { ownerId },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      include: {
        versions: { select: { number: true, itemCount: true } },
        _count: { select: { items: { where: { deletedAt: null } } } },
      },
    });
    return {
      lists: rows.map((row) => {
        const latest = row.versions.reduce<{
          number: number;
          itemCount: number;
        } | null>(
          (best, v) => (!best || v.number > best.number ? v : best),
          null,
        );
        return {
          ...listView(row, {
            versionCount: row.versions.length,
            latestVersion: latest?.number ?? null,
          }),
          // A draft counts its active items; a confirmed list its last version.
          itemCount:
            row.status === 'CONFIRMED' && latest
              ? latest.itemCount
              : row._count.items,
        };
      }),
    };
  }

  /** The list with every item (deleted ones flagged) and its summary. */
  async get(ownerId: string, listId: string, onlyNeedsReview = false) {
    const row = await this.prisma.productList.findFirst({
      where: { id: listId, ownerId },
      include: {
        items: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
        warnings: { orderBy: { createdAt: 'asc' } },
        versions: { select: { number: true } },
      },
    });
    if (!row) throw new NotFoundException();
    const items = row.items.map((item) =>
      itemView({ ...item, source: item.source }),
    );
    const latest = row.versions.reduce<number | null>(
      (best, v) => (best === null || v.number > best ? v.number : best),
      null,
    );
    const summary = summarize(
      row.items.map((item) => ({
        id: item.id,
        position: item.position,
        description: item.description,
        quantity: decimalToString(item.quantity),
        reasons: reasonsOf(item),
        deleted: item.deletedAt !== null,
      })),
    );
    return {
      list: listView(row, {
        versionCount: row.versions.length,
        latestVersion: latest,
      }),
      summary,
      editable: row.status === 'READY_FOR_REVIEW' || row.status === 'FAILED',
      items: onlyNeedsReview ? items.filter((i) => i.needsReview) : items,
      warnings: row.warnings.map(warningView),
    };
  }

  async rename(ownerId: string, listId: string, name: string) {
    const updated = await this.prisma.productList.updateMany({
      where: { id: listId, ownerId },
      data: { name, updatedAt: this.clock.now() },
    });
    if (updated.count === 0) throw new NotFoundException();
    return { name };
  }

  /** HU-016: the list and its file are deleted for good; it also cancels a run. */
  async remove(ownerId: string, listId: string): Promise<void> {
    const key = await this.prisma.$transaction(async (tx) => {
      await lockOwnedList(tx, ownerId, listId);
      const list = await tx.productList.findUniqueOrThrow({
        where: { id: listId },
        select: { storageKey: true },
      });
      await tx.productList.delete({ where: { id: listId } });
      await tx.storageDeletion.upsert({
        where: { key: list.storageKey },
        create: { key: list.storageKey },
        update: {},
      });
      return list.storageKey;
    });
    try {
      await this.storage.delete(key);
      await this.prisma.storageDeletion.deleteMany({ where: { key } });
    } catch {
      // The worker retries until the file is gone.
      this.logger.warn({ event: 'lists.file_delete_deferred' });
    }
  }

  /** HU-016: a signed link, only after the owner is verified. */
  async downloadLink(ownerId: string, listId: string) {
    const row = await this.prisma.productList.findFirst({
      where: { id: listId, ownerId },
      select: {
        storageKey: true,
        originalFilename: true,
        format: true,
        name: true,
      },
    });
    if (!row) throw new NotFoundException();
    const extension = row.format === 'TEXT' ? '.txt' : '';
    let url: string;
    try {
      url = await this.storage.signedDownloadUrl(row.storageKey, {
        expiresInSeconds: SIGNED_URL_TTL_SECONDS,
        filename: row.originalFilename ?? `${row.name}${extension}`,
        contentType: FORMAT_MIME[row.format],
      });
    } catch (error) {
      if (error instanceof TransientIngestionError) throw storageUnavailable();
      throw error;
    }
    return {
      url,
      expiresAt: new Date(
        this.clock.now().getTime() + SIGNED_URL_TTL_SECONDS * 1000,
      ).toISOString(),
    };
  }

  /** HU-017, HU-023: one run at a time; replacing edited items needs consent. */
  async reprocess(ownerId: string, listId: string, confirmReplace: boolean) {
    await this.prisma.$transaction(async (tx) => {
      const list = await lockOwnedList(tx, ownerId, listId);
      if (list.status === 'UPLOADED' || list.status === 'PROCESSING') {
        throw processingInProgress();
      }
      if (list.status === 'CONFIRMED') throw listNotEditable(list.status);
      const [extractedItems, editedItems, manualItems] = await Promise.all([
        tx.productListItem.count({ where: { listId, source: 'EXTRACTED' } }),
        tx.productListItem.count({
          where: { listId, source: 'EXTRACTED', version: { gt: 1 } },
        }),
        tx.productListItem.count({ where: { listId, source: 'MANUAL' } }),
      ]);
      if (extractedItems > 0 && !confirmReplace) {
        throw reprocessConfirmationRequired({
          extractedItems,
          editedItems,
          manualItems,
        });
      }
      await queueListForProcessing(tx, listId, this.clock.now());
    });
    return this.get(ownerId, listId);
  }

  /** HU-023: a FAILED list becomes a draft to fill in by hand. */
  async continueManually(ownerId: string, listId: string) {
    await this.prisma.$transaction(async (tx) => {
      const list = await lockOwnedList(tx, ownerId, listId);
      if (list.status !== 'FAILED') throw notFailed();
      await tx.productList.update({
        where: { id: listId },
        data: {
          status: 'READY_FOR_REVIEW',
          failureCode: null,
          failureReference: null,
          activeRequestId: null,
          processingToken: null,
          updatedAt: this.clock.now(),
        },
      });
    });
    return this.get(ownerId, listId);
  }
}
