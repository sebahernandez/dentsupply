import type { BrandDictionary } from './brand-dictionary.js';
import { parsePresentation } from './presentation.js';
import type { BaseUnit, BrandMatch, NeedsReviewReason } from './types.js';

/** Bump whenever a parsing rule changes; stored with every normalization. */
export const NORMALIZER_VERSION = '1.0.0';

export interface Normalization {
  normalizerVersion: string;
  brandMatch: BrandMatch;
  /** Canonical brand id, only when the raw brand matched the dictionary. */
  brandId: string | null;
  packType: string | null;
  unitsPerPack: number | null;
  unitType: string | null;
  contentPerUnit: string | null;
  contentUnit: BaseUnit | null;
  needsReview: NeedsReviewReason[];
}

export interface NormalizationInput {
  title: string | null;
  brandRaw: string | null;
}

/** Pure, deterministic normalization of one publication. */
export function normalizePublication(
  input: NormalizationInput,
  brands: BrandDictionary,
): Normalization {
  const brand = brands.resolve(input.brandRaw);
  const presentation = parsePresentation(input.title);
  return {
    normalizerVersion: NORMALIZER_VERSION,
    brandMatch: brand ? 'NORMALIZED' : 'UNNORMALIZED',
    brandId: brand?.id ?? null,
    ...presentation,
  };
}

/** Manual corrections; a null field means "not overridden". */
export interface NormalizationOverride {
  brandId: string | null;
  packType: string | null;
  unitsPerPack: number | null;
  unitType: string | null;
  contentPerUnit: string | null;
  contentUnit: BaseUnit | null;
}

export interface EffectiveNormalization {
  brandId: string | null;
  packType: string | null;
  unitsPerPack: number | null;
  unitType: string | null;
  contentPerUnit: string | null;
  contentUnit: BaseUnit | null;
}

/**
 * The values to use everywhere: a manual override always wins over the
 * automatic normalization. Content and its unit are overridden together.
 */
export function effectiveNormalization(
  auto: Pick<
    Normalization,
    | 'brandId'
    | 'packType'
    | 'unitsPerPack'
    | 'unitType'
    | 'contentPerUnit'
    | 'contentUnit'
  >,
  override: NormalizationOverride,
): EffectiveNormalization {
  const contentOverridden =
    override.contentPerUnit !== null && override.contentUnit !== null;
  return {
    brandId: override.brandId ?? auto.brandId,
    packType: override.packType ?? auto.packType,
    unitsPerPack: override.unitsPerPack ?? auto.unitsPerPack,
    unitType: override.unitType ?? auto.unitType,
    contentPerUnit: contentOverridden
      ? override.contentPerUnit
      : auto.contentPerUnit,
    contentUnit: contentOverridden ? override.contentUnit : auto.contentUnit,
  };
}

/** Field-by-field equality of two automatic normalizations. */
export function sameNormalization(a: Normalization, b: Normalization): boolean {
  return (
    a.normalizerVersion === b.normalizerVersion &&
    a.brandMatch === b.brandMatch &&
    a.brandId === b.brandId &&
    a.packType === b.packType &&
    a.unitsPerPack === b.unitsPerPack &&
    a.unitType === b.unitType &&
    a.contentPerUnit === b.contentPerUnit &&
    a.contentUnit === b.contentUnit &&
    [...a.needsReview].sort().join(',') === [...b.needsReview].sort().join(',')
  );
}

/** Adds the AMBIGUOUS_PRICE review reason (idempotent, keeps a stable order). */
export function withPriceReview(
  normalization: Normalization,
  priceAmbiguous: boolean,
): Normalization {
  const rest = normalization.needsReview.filter((r) => r !== 'AMBIGUOUS_PRICE');
  return {
    ...normalization,
    needsReview: priceAmbiguous ? [...rest, 'AMBIGUOUS_PRICE'] : rest,
  };
}
