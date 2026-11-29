import type { Prisma } from '@dentsupply/db';
import {
  EMPTY_PRESENTATION,
  type ExtractedItem,
  type ExtractedSnapshot,
  type ItemContent,
  type ItemEvidence,
  type ItemPresentation,
} from '../domain/item.js';
import { parseReasons, type ItemReason } from '../domain/reasons.js';

type Json = Prisma.InputJsonValue;

export const toJson = (value: unknown): Json => value as Json;

/** Decimal columns come back as Prisma.Decimal; the domain uses exact strings. */
export const decimalToString = (
  value: { toFixed(): string } | null | undefined,
): string | null =>
  value === null || value === undefined ? null : value.toFixed();

export function readPresentation(value: unknown): ItemPresentation {
  if (typeof value !== 'object' || value === null) {
    return { ...EMPTY_PRESENTATION };
  }
  return { ...EMPTY_PRESENTATION, ...(value as Partial<ItemPresentation>) };
}

export function snapshotOf(
  content: ItemContent,
  reasons: ItemReason[],
): ExtractedSnapshot {
  return {
    description: content.description,
    quantity: content.quantity,
    unit: content.unit,
    brand: content.brand,
    code: content.code,
    presentation: content.presentation,
    reasons,
  };
}

/** Row of ProductListItem created from an extracted item (HU-018). */
export function extractedItemRow(
  listId: string,
  position: number,
  item: ExtractedItem,
): Prisma.ProductListItemCreateManyInput {
  return {
    listId,
    position,
    source: 'EXTRACTED',
    description: item.description,
    quantity: item.quantity,
    unit: item.unit,
    brand: item.brand,
    code: item.code,
    presentation: toJson(item.presentation),
    reasons: toJson(item.reasons),
    extracted: toJson(snapshotOf(item, item.reasons)),
    evidence: toJson(item.evidence),
  };
}

export interface StoredItem {
  id: string;
  position: number;
  source: 'EXTRACTED' | 'MANUAL';
  description: string;
  quantity: { toFixed(): string } | null;
  unit: string | null;
  brand: string | null;
  code: string | null;
  presentation: unknown;
  reasons: unknown;
  extracted: unknown;
  evidence: unknown;
  deletedAt: Date | null;
  version: number;
}

export function contentOf(row: StoredItem): ItemContent {
  return {
    description: row.description,
    quantity: decimalToString(row.quantity),
    unit: row.unit,
    brand: row.brand,
    code: row.code,
    presentation: readPresentation(row.presentation),
  };
}

export const reasonsOf = (row: { reasons: unknown }): ItemReason[] =>
  parseReasons(row.reasons);

export const evidenceOf = (row: { evidence: unknown }): ItemEvidence | null =>
  typeof row.evidence === 'object' && row.evidence !== null
    ? (row.evidence as ItemEvidence)
    : null;

export function snapshotFromJson(value: unknown): ExtractedSnapshot | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  return {
    description:
      typeof record.description === 'string' ? record.description : '',
    quantity: (record.quantity as string | null) ?? null,
    unit: (record.unit as string | null) ?? null,
    brand: (record.brand as string | null) ?? null,
    code: (record.code as string | null) ?? null,
    presentation: readPresentation(record.presentation),
    reasons: parseReasons(record.reasons),
  };
}
