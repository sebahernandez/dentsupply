import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@dentsupply/db';
import {
  buildDraftChannel,
  buildRfqText,
  evaluateSelection,
  type DraftChannelLink,
  type ItemEvaluation,
  type RfqLineInput,
} from '@dentsupply/comparison';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import { PRISMA } from '../../database.module.js';
import {
  noSelection,
  regenerateConfirmationRequired,
  selectionEmpty,
} from '../http/comparison-errors.js';
import { asJson } from './json.js';
import { lockOwnedRun } from './locks.js';
import { runJson, suggestionOf } from './views.js';

/** Shown after the user opens a channel: the platform never learns the rest. */
export const OPEN_NOTICE =
  'Revisa el mensaje y envíalo desde la aplicación que se abrió. DentSupply no sabe si el mensaje se envió.';

interface DraftRow {
  id: string;
  runId: string;
  supplierId: string;
  supplierName: string;
  itemIds: Prisma.JsonValue;
  subject: string;
  body: string;
  selectionChanged: boolean;
  createdAt: Date;
  updatedAt: Date;
  opens?: { channelKind: string; withoutText: boolean; openedAt: Date }[];
}

/**
 * Draft view. There is deliberately no "sent" or "received" anywhere: a draft
 * is text the owner may open in WhatsApp or e-mail (HU-048, HU-049).
 */
const draftView = (row: DraftRow) => ({
  id: row.id,
  runId: row.runId,
  supplierId: row.supplierId,
  supplierName: row.supplierName,
  itemIds: row.itemIds as string[],
  subject: row.subject,
  body: row.body,
  selectionChanged: row.selectionChanged,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  // Private to the owner: "abriste WhatsApp el ...".
  opens: (row.opens ?? []).map((o) => ({
    channel: o.channelKind,
    withoutText: o.withoutText,
    openedAt: o.openedAt.toISOString(),
  })),
});

/**
 * RFQ drafts of a selection (HU-048, HU-049): one editable text per supplier
 * with assigned items, links for the supplier's REGISTERED channels, and a
 * private record of each time the owner opened one. The server sends nothing.
 */
@Injectable()
export class DraftsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private async ownedRun(ownerId: string, listId: string, runId: string) {
    const run = await this.prisma.comparisonRun.findFirst({
      where: { id: runId, listId, ownerId },
      select: { id: true },
    });
    if (!run) throw new NotFoundException();
  }

  private async ownedDraft(
    ownerId: string,
    listId: string,
    runId: string,
    draftId: string,
  ) {
    const draft = await this.prisma.rfqDraft.findFirst({
      where: { id: draftId, runId, ownerId, run: { listId } },
      include: { opens: { orderBy: { openedAt: 'asc' } } },
    });
    if (!draft) throw new NotFoundException();
    return draft;
  }

  async list(ownerId: string, listId: string, runId: string) {
    await this.ownedRun(ownerId, listId, runId);
    const drafts = await this.prisma.rfqDraft.findMany({
      where: { runId, ownerId },
      include: { opens: { orderBy: { openedAt: 'asc' } } },
      orderBy: [{ supplierName: 'asc' }, { id: 'asc' }],
    });
    return { drafts: drafts.map(draftView) };
  }

  async get(ownerId: string, listId: string, runId: string, draftId: string) {
    return {
      draft: draftView(await this.ownedDraft(ownerId, listId, runId, draftId)),
    };
  }

  /**
   * Generates one draft per supplier of the current selection. Existing
   * drafts are only replaced after an explicit confirmation, because that
   * discards the user's edits.
   */
  async generate(
    ownerId: string,
    listId: string,
    runId: string,
    confirmRegenerate: boolean,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await lockOwnedRun(tx, ownerId, listId, runId);
      const run = runJson(
        await tx.comparisonRun.findFirstOrThrow({
          where: { id: runId },
          select: { items: true, strategies: true },
        }),
      );
      const selection = await tx.comparisonSelection.findUnique({
        where: { runId },
      });
      if (!selection) throw noSelection();
      const picks = selection.picks as Record<string, string | null>;
      const { plan } = evaluateSelection(
        run.items,
        picks,
        suggestionOf(run, selection.startStrategy),
      );
      const assigned = plan.lines.filter((l) => l.supplierId !== null);
      if (assigned.length === 0) throw selectionEmpty();
      const existing = await tx.rfqDraft.count({ where: { runId } });
      if (existing > 0 && !confirmRegenerate) {
        throw regenerateConfirmationRequired();
      }

      const itemById = new Map<string, ItemEvaluation>(
        run.items.map((i) => [i.itemId, i]),
      );
      const bySupplier = new Map<
        string,
        { name: string; lines: RfqLineInput[]; itemIds: string[] }
      >();
      for (const line of assigned) {
        const item = itemById.get(line.itemId);
        const offer = item?.offers.find(
          (o) => o.publicationId === line.publicationId,
        );
        if (!item || !offer || line.supplierId === null) continue;
        const entry = bySupplier.get(line.supplierId) ?? {
          name: offer.supplierName,
          lines: [],
          itemIds: [],
        };
        entry.lines.push({
          description: item.description,
          quantity: item.quantity,
          unit: item.unit,
          offer: {
            title: offer.title,
            code: offer.code,
            brand: offer.brand,
            packs: offer.packs,
            pack: offer.pack,
          },
        });
        entry.itemIds.push(item.itemId);
        bySupplier.set(line.supplierId, entry);
      }

      await tx.rfqDraft.deleteMany({ where: { runId } });
      const now = this.clock.now();
      for (const [supplierId, entry] of bySupplier) {
        const text = buildRfqText(entry.lines);
        await tx.rfqDraft.create({
          data: {
            ownerId,
            runId,
            supplierId,
            supplierName: entry.name,
            itemIds: asJson(entry.itemIds),
            subject: text.subject,
            body: text.body,
            createdAt: now,
            updatedAt: now,
          },
        });
      }
    });
    return this.list(ownerId, listId, runId);
  }

  /** Autosave of the free text (HU-048). */
  async update(
    ownerId: string,
    listId: string,
    runId: string,
    draftId: string,
    patch: { subject?: string; body?: string },
  ) {
    await this.ownedDraft(ownerId, listId, runId, draftId);
    await this.prisma.rfqDraft.update({
      where: { id: draftId },
      data: {
        ...(patch.subject === undefined ? {} : { subject: patch.subject }),
        ...(patch.body === undefined ? {} : { body: patch.body }),
        updatedAt: this.clock.now(),
      },
    });
    return this.get(ownerId, listId, runId, draftId);
  }

  private async channelLinks(
    supplierId: string,
    subject: string,
    body: string,
  ): Promise<DraftChannelLink[]> {
    const channels = await this.prisma.supplierContactChannel.findMany({
      where: { supplierId },
      orderBy: [{ kind: 'asc' }, { value: 'asc' }],
    });
    return channels.flatMap((channel) => {
      const link = buildDraftChannel(channel, subject, body);
      return link ? [link] : [];
    });
  }

  /**
   * The channels the supplier registered, with the link of each. Reading this
   * opens nothing and records nothing; "Copiar texto" is always available.
   */
  async channels(
    ownerId: string,
    listId: string,
    runId: string,
    draftId: string,
  ) {
    const draft = await this.ownedDraft(ownerId, listId, runId, draftId);
    const links = await this.channelLinks(
      draft.supplierId,
      draft.subject,
      draft.body,
    );
    return {
      draftId,
      copyText: { subject: draft.subject, body: draft.body },
      whatsapp: links.filter((l) => l.kind === 'WHATSAPP'),
      email: links.filter((l) => l.kind === 'EMAIL'),
      others: links.filter((l) => !l.carriesText),
      // Several channels of one type: the user chooses before opening.
      mustChoose: {
        WHATSAPP: links.filter((l) => l.kind === 'WHATSAPP').length > 1,
        EMAIL: links.filter((l) => l.kind === 'EMAIL').length > 1,
      },
    };
  }

  /**
   * The user tapped a channel: record it privately and return the link to
   * open. Nothing is sent from here and the draft never becomes "sent".
   */
  async open(
    ownerId: string,
    listId: string,
    runId: string,
    draftId: string,
    channelId: string,
    withoutText: boolean,
  ) {
    const draft = await this.ownedDraft(ownerId, listId, runId, draftId);
    const links = await this.channelLinks(
      draft.supplierId,
      draft.subject,
      draft.body,
    );
    const link = links.find((l) => l.channelId === channelId);
    if (!link) throw new NotFoundException();
    const plain = withoutText || !link.carriesText;
    await this.prisma.rfqDraftOpen.create({
      data: {
        draftId,
        channelKind: link.kind,
        withoutText: plain && link.carriesText,
        openedAt: this.clock.now(),
      },
    });
    return {
      href: plain ? link.hrefWithoutText : link.href,
      kind: link.kind,
      tooLong: link.tooLong,
      notice: OPEN_NOTICE,
      ...(await this.get(ownerId, listId, runId, draftId)),
    };
  }
}
