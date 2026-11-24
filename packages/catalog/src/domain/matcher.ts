import {
  attributeValuesEqual,
  describeValue,
  extractAttributes,
  type AttributeDef,
  type Extracted,
  type VariantAttributeValue,
} from './attributes.js';
import { normalizeGtin, normalizeManufacturerCode } from './identifiers.js';
import {
  findSequence,
  strictlyContains,
  tokenize,
  type Span,
} from './text-match.js';
import type { BaseUnit, MatchLevel, MatchReviewReason } from './types.js';

/**
 * Rule-based, explainable matching of a publication against the canonical
 * variants (HU-027). There are no numeric scores: every outcome comes from a
 * named rule and carries the evidence that triggered it. ALTERNATIVE is not
 * produced here: it is derived from the functional category, never inferred.
 *
 * Bump the version whenever a rule changes; it is stored in every link.
 */
export const MATCHING_RULES_VERSION = '1.0.0';

/**
 * What the matcher may look at. The supplier (kind, plan, payment status) is
 * deliberately NOT part of the input: neutrality is enforced by the type.
 */
export interface MatchPublication {
  title: string | null;
  /** Effective canonical brand (manual override included); null = unknown. */
  brandId: string | null;
  /** Slug of `brandId`, for readable evidence. */
  brandSlug: string | null;
  /** As declared; validated and normalized by the matcher. */
  gtin: string | null;
  manufacturerCode: string | null;
  /** Effective content per unit (manual override included). */
  contentPerUnit: string | null;
  contentUnit: BaseUnit | null;
}

export interface MatchVariant {
  id: string;
  key: string;
  productId: string;
  productKey: string;
  brandId: string;
  brandSlug: string;
  productLine: string;
  lineAliases: readonly string[];
  categoryKey: string;
  attributeDefs: readonly AttributeDef[];
  attributes: Readonly<Record<string, VariantAttributeValue>>;
  /** Already normalized (GTIN-14 digits, upper-case alphanumeric codes). */
  gtins: readonly string[];
  manufacturerCodes: readonly string[];
}

export type MatchRule =
  | 'IDENTIFIER_GTIN'
  | 'IDENTIFIER_MANUFACTURER_CODE'
  | 'ATTRIBUTES_COMPLETE'
  | 'ATTRIBUTES_PARTIAL';

export interface MatchedField {
  field: string;
  publicationValue: string;
  variantValue: string;
}

export interface MatchEvidence {
  rule: MatchRule;
  matchedFields: MatchedField[];
  /** Variant attributes the publication does not declare (POSSIBLE). */
  unconfirmed: string[];
  rulesVersion: string;
}

export interface Contradiction {
  field: string;
  publicationValue: string;
  variantValue: string;
}

export interface CandidateNote {
  variantKey: string;
  identifier?: 'GTIN' | 'MANUFACTURER_CODE';
  contradictions: Contradiction[];
  level?: MatchLevel;
}

export interface DecisionDetail {
  rulesVersion: string;
  note: string;
  candidates: CandidateNote[];
}

export type MatchDecision =
  | {
      outcome: 'LINKED';
      variantId: string;
      variantKey: string;
      level: MatchLevel;
      evidence: MatchEvidence;
    }
  | { outcome: 'UNCLASSIFIED'; detail: DecisionDetail }
  | {
      outcome: 'REVIEW';
      reason: MatchReviewReason;
      detail: DecisionDetail;
    };

interface Evaluated {
  variant: MatchVariant;
  brand: 'SAME' | 'DIFFERENT' | 'UNKNOWN';
  identifier: 'GTIN' | 'MANUFACTURER_CODE' | null;
  contradictions: Contradiction[];
  matched: MatchedField[];
  unconfirmed: string[];
}

export function matchPublication(
  publication: MatchPublication,
  variants: readonly MatchVariant[],
): MatchDecision {
  const ordered = [...variants].sort((a, b) => a.key.localeCompare(b.key));
  const gtin = normalizeGtin(publication.gtin);
  const code = normalizeManufacturerCode(publication.manufacturerCode);
  const titleTokens = tokenize(publication.title ?? '');
  const extractionByCategory = new Map<string, Record<string, Extracted>>();

  const evaluated: Evaluated[] = ordered.map((variant) => {
    let extracted = extractionByCategory.get(variant.categoryKey);
    if (!extracted) {
      extracted = extractAttributes(variant.attributeDefs, publication);
      extractionByCategory.set(variant.categoryKey, extracted);
    }
    const brand =
      publication.brandId === null
        ? 'UNKNOWN'
        : publication.brandId === variant.brandId
          ? 'SAME'
          : 'DIFFERENT';
    const contradictions: Contradiction[] = [];
    const matched: MatchedField[] = [];
    const unconfirmed: string[] = [];
    for (const key of Object.keys(variant.attributes).sort()) {
      const expected = variant.attributes[key] as VariantAttributeValue;
      const found = extracted[key];
      if (found?.status === 'DECLARED') {
        const field = `attribute:${key}`;
        if (attributeValuesEqual(found.value, expected)) {
          matched.push({
            field,
            publicationValue: describeValue(found.value),
            variantValue: describeValue(expected),
          });
        } else {
          contradictions.push({
            field,
            publicationValue: describeValue(found.value),
            variantValue: describeValue(expected),
          });
        }
      } else {
        // Undeclared or ambiguous in the title: it can neither confirm nor
        // contradict.
        unconfirmed.push(key);
      }
    }
    if (brand === 'DIFFERENT') {
      contradictions.push({
        field: 'brand',
        publicationValue: publication.brandSlug ?? publication.brandId ?? '',
        variantValue: variant.brandSlug,
      });
    }
    let identifier: Evaluated['identifier'] = null;
    if (gtin !== null && variant.gtins.includes(gtin)) identifier = 'GTIN';
    else if (
      code !== null &&
      brand === 'SAME' &&
      variant.manufacturerCodes.includes(code)
    ) {
      identifier = 'MANUFACTURER_CODE';
    }
    return { variant, brand, identifier, contradictions, matched, unconfirmed };
  });

  const note = (e: Evaluated, level?: MatchLevel): CandidateNote => ({
    variantKey: e.variant.key,
    ...(e.identifier ? { identifier: e.identifier } : {}),
    contradictions: e.contradictions,
    ...(level ? { level } : {}),
  });
  const detail = (text: string, notes: CandidateNote[]): DecisionDetail => ({
    rulesVersion: MATCHING_RULES_VERSION,
    note: text,
    candidates: notes,
  });

  // ---- Rule family 1: strong identifiers -------------------------------
  const hits = evaluated.filter((e) => e.identifier !== null);
  if (hits.length > 0) {
    const conflicted = hits.filter((e) => e.contradictions.length > 0);
    if (conflicted.length > 0) {
      return {
        outcome: 'REVIEW',
        reason: 'IDENTIFIER_CONFLICT',
        detail: detail(
          'a strong identifier matches a variant but the brand or a declared clinical attribute contradicts it',
          hits.map((e) => note(e)),
        ),
      };
    }
    if (hits.length > 1) {
      return {
        outcome: 'REVIEW',
        reason: 'TIE',
        detail: detail(
          'strong identifiers match more than one variant',
          hits.map((e) => note(e, 'EXACT')),
        ),
      };
    }
    const hit = hits[0] as Evaluated;
    const identifierField: MatchedField =
      hit.identifier === 'GTIN'
        ? {
            field: 'gtin',
            publicationValue: gtin as string,
            variantValue: gtin as string,
          }
        : {
            field: 'manufacturerCode',
            publicationValue: code as string,
            variantValue: code as string,
          };
    return {
      outcome: 'LINKED',
      variantId: hit.variant.id,
      variantKey: hit.variant.key,
      level: 'EXACT',
      evidence: {
        rule:
          hit.identifier === 'GTIN'
            ? 'IDENTIFIER_GTIN'
            : 'IDENTIFIER_MANUFACTURER_CODE',
        matchedFields: [
          identifierField,
          ...(hit.brand === 'SAME'
            ? [
                {
                  field: 'brand',
                  publicationValue: hit.variant.brandSlug,
                  variantValue: hit.variant.brandSlug,
                },
              ]
            : []),
          ...hit.matched,
        ],
        unconfirmed: hit.unconfirmed,
        rulesVersion: MATCHING_RULES_VERSION,
      },
    };
  }

  // ---- Rule family 2: brand + product line + clinical attributes -------
  const lineSpans = productLineSpans(titleTokens, evaluated);
  const candidates = evaluated.filter(
    (e) =>
      e.brand === 'SAME' &&
      lineSpans.has(e.variant.productId) &&
      e.contradictions.length === 0,
  );
  const discarded = evaluated.filter(
    (e) =>
      e.brand === 'SAME' &&
      lineSpans.has(e.variant.productId) &&
      e.contradictions.length > 0,
  );
  const exact = candidates.filter((e) => e.unconfirmed.length === 0);
  const possible = candidates.filter((e) => e.unconfirmed.length > 0);

  const pickFrom = (
    pool: Evaluated[],
    level: MatchLevel,
  ): MatchDecision | null => {
    if (pool.length === 0) return null;
    if (pool.length > 1) {
      return {
        outcome: 'REVIEW',
        reason: 'TIE',
        detail: detail(
          `more than one variant satisfies the same ${level} rule`,
          pool.map((e) => note(e, level)),
        ),
      };
    }
    const chosen = pool[0] as Evaluated;
    const span = lineSpans.get(chosen.variant.productId) as Span;
    return {
      outcome: 'LINKED',
      variantId: chosen.variant.id,
      variantKey: chosen.variant.key,
      level,
      evidence: {
        rule: level === 'EXACT' ? 'ATTRIBUTES_COMPLETE' : 'ATTRIBUTES_PARTIAL',
        matchedFields: [
          {
            field: 'brand',
            publicationValue: chosen.variant.brandSlug,
            variantValue: chosen.variant.brandSlug,
          },
          {
            field: 'productLine',
            publicationValue: titleTokens
              .slice(span.start, span.start + span.length)
              .join(' '),
            variantValue: chosen.variant.productLine,
          },
          ...chosen.matched,
        ],
        unconfirmed: chosen.unconfirmed,
        rulesVersion: MATCHING_RULES_VERSION,
      },
    };
  };

  const decision = pickFrom(exact, 'EXACT') ?? pickFrom(possible, 'POSSIBLE');
  if (decision) return decision;
  return {
    outcome: 'UNCLASSIFIED',
    detail: detail(
      'no canonical variant satisfies a matching rule',
      discarded.map((e) => note(e)),
    ),
  };
}

/**
 * Products whose line (or alias) appears in the title, with the matched span.
 * When two lines of the same brand match and one contains the other
 * ("Flow" inside "Flow Plus"), only the longer one counts.
 */
function productLineSpans(
  titleTokens: readonly string[],
  evaluated: readonly Evaluated[],
): Map<string, Span> {
  const spans = new Map<string, Span & { brandId: string }>();
  for (const { variant } of evaluated) {
    if (spans.has(variant.productId)) continue;
    let best: Span | null = null;
    for (const label of [variant.productLine, ...variant.lineAliases]) {
      for (const span of findSequence(titleTokens, tokenize(label))) {
        if (!best || span.length > best.length) best = span;
      }
    }
    if (best)
      spans.set(variant.productId, { ...best, brandId: variant.brandId });
  }
  const kept = new Map<string, Span>();
  for (const [productId, span] of spans) {
    const shadowed = [...spans.entries()].some(
      ([otherId, other]) =>
        otherId !== productId &&
        other.brandId === span.brandId &&
        strictlyContains(other, span),
    );
    if (!shadowed)
      kept.set(productId, { start: span.start, length: span.length });
  }
  return kept;
}
