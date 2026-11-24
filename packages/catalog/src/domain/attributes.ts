import { D } from './decimal.js';
import type { BaseUnit } from './types.js';
import {
  findSequence,
  strictlyContains,
  tokenize,
  type Span,
} from './text-match.js';

/** Clinical attribute whose value is one of a curated list (shade, size...). */
export interface EnumAttributeDef {
  key: string;
  label: string;
  type: 'enum';
  values: { value: string; aliases: string[] }[];
}

/**
 * Content per unit (for example 1.8 ML per carpule). Its value comes from the
 * publication's effective normalization, not from the title.
 */
export interface ContentAttributeDef {
  key: 'contentPerUnit';
  label: string;
  type: 'content';
  unit: BaseUnit;
}

export type AttributeDef = EnumAttributeDef | ContentAttributeDef;

export type VariantAttributeValue = string | { amount: string; unit: BaseUnit };

export type Extracted =
  | {
      status: 'DECLARED';
      value: VariantAttributeValue;
      source: 'title' | 'normalization';
    }
  | { status: 'UNDECLARED' }
  /** The title carries more than one allowed value: never picked. */
  | { status: 'AMBIGUOUS'; candidates: string[] };

export interface ExtractionInput {
  title: string | null;
  /** From the effective normalization (manual overrides included). */
  contentPerUnit: string | null;
  contentUnit: BaseUnit | null;
}

/**
 * Deterministic extraction of the clinical attributes a publication declares.
 * Unknown stays unknown: an attribute with no allowed value in the title is
 * UNDECLARED and one with two different allowed values is AMBIGUOUS; nothing
 * is ever guessed or inferred from similarity.
 */
export function extractAttributes(
  defs: readonly AttributeDef[],
  input: ExtractionInput,
): Record<string, Extracted> {
  const titleTokens = tokenize(input.title ?? '');
  const out: Record<string, Extracted> = {};
  for (const def of defs) {
    out[def.key] =
      def.type === 'content'
        ? extractContent(input)
        : extractEnum(def, titleTokens);
  }
  return out;
}

function extractContent(input: ExtractionInput): Extracted {
  if (input.contentPerUnit === null || input.contentUnit === null) {
    return { status: 'UNDECLARED' };
  }
  return {
    status: 'DECLARED',
    source: 'normalization',
    value: {
      amount: new D(input.contentPerUnit).toFixed(),
      unit: input.contentUnit,
    },
  };
}

function extractEnum(
  def: EnumAttributeDef,
  titleTokens: readonly string[],
): Extracted {
  const matches: { value: string; span: Span }[] = [];
  for (const allowed of def.values) {
    for (const text of [allowed.value, ...allowed.aliases]) {
      for (const span of findSequence(titleTokens, tokenize(text))) {
        matches.push({ value: allowed.value, span });
      }
    }
  }
  // "A3.5" must not also count as "A3": drop matches inside a longer one.
  const kept = matches.filter(
    (m) => !matches.some((other) => strictlyContains(other.span, m.span)),
  );
  const distinct = [...new Set(kept.map((m) => m.value))].sort();
  if (distinct.length === 0) return { status: 'UNDECLARED' };
  if (distinct.length > 1) return { status: 'AMBIGUOUS', candidates: distinct };
  return { status: 'DECLARED', source: 'title', value: distinct[0] as string };
}

export function attributeValuesEqual(
  a: VariantAttributeValue,
  b: VariantAttributeValue,
): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  return a.unit === b.unit && new D(a.amount).eq(new D(b.amount));
}

/** Human-readable value, used in evidence. */
export function describeValue(value: VariantAttributeValue): string {
  return typeof value === 'string'
    ? value
    : `${new D(value.amount).toFixed()} ${value.unit}`;
}
