/** A result group before pagination: a canonical variant or one publication. */
export interface Candidate {
  groupId: string;
  kind: 'VARIANT' | 'UNCLASSIFIED';
  /** Display name, used only as a deterministic tiebreak. */
  name: string;
  brandSlug: string | null;
  brandName: string | null;
  attributes: Record<string, unknown> | null;
  /** The query is exactly one of the group's SKU / GTIN / manufacturer codes. */
  codeMatch: boolean;
  /** Mean per-token relevance, 0..1 (4 decimals). */
  score: number;
  sourceIds: string[];
}
