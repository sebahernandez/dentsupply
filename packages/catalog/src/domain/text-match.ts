/**
 * Token-level text matching used to find allowed attribute values and product
 * lines inside a publication title. Matching is on whole tokens (never on
 * substrings) and ignores case and accents.
 */

/**
 * Lowercases, strips accents and splits into tokens. Decimal commas become
 * dots ("3,5" -> "3.5"), "2 %" becomes "2%" and every other punctuation
 * separates tokens.
 */
export function tokenize(text: string): string[] {
  const folded = text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/(\d)\s+%/g, '$1%')
    .replace(/(\d),(\d)/g, '$1.$2');
  return folded.match(/[\p{L}\p{N}]+(?:\.\p{N}+)*%?/gu) ?? [];
}

export interface Span {
  start: number;
  length: number;
}

/** Every position where `needle` occurs as a whole token sequence. */
export function findSequence(
  haystack: readonly string[],
  needle: readonly string[],
): Span[] {
  const found: Span[] = [];
  if (needle.length === 0) return found;
  for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    if (needle.every((token, offset) => haystack[i + offset] === token)) {
      found.push({ start: i, length: needle.length });
    }
  }
  return found;
}

/** True when `outer` fully contains `inner` and is strictly longer. */
export const strictlyContains = (outer: Span, inner: Span): boolean =>
  outer.length > inner.length &&
  outer.start <= inner.start &&
  outer.start + outer.length >= inner.start + inner.length;
