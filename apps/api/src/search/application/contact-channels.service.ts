import { Inject, Injectable } from '@nestjs/common';
import type { ContactChannelKind, PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import { normalizeContactValue } from '../domain/contact.js';

export class InvalidContactChannelError extends Error {
  constructor(readonly kind: ContactChannelKind) {
    super(`Invalid ${kind} contact channel`);
    this.name = 'InvalidContactChannelError';
  }
}

/**
 * Write side of the supplier contact channels (HU-005). A value is validated
 * and normalized BEFORE it is stored: only https, mailto, tel and WhatsApp
 * (wa.me / api.whatsapp.com over https) survive. The real data and its screens
 * arrive with the supplier work (task 07); this is the single entry point they
 * must use. Reads validate again, so a row written any other way is still
 * never exposed.
 */
@Injectable()
export class ContactChannelsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async register(
    supplierId: string,
    kind: ContactChannelKind,
    value: string,
  ): Promise<{ id: string; value: string }> {
    const normalized = normalizeContactValue(kind, value);
    if (normalized === null) throw new InvalidContactChannelError(kind);
    const row = await this.prisma.supplierContactChannel.upsert({
      where: { supplierId_kind_value: { supplierId, kind, value: normalized } },
      create: { supplierId, kind, value: normalized },
      update: {},
    });
    return { id: row.id, value: row.value };
  }
}
