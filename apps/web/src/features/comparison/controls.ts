import type { OfferApproval, VariantChoiceItem } from '@/lib/api/types';

/**
 * What the confirmed-version screen needs to let the owner prepare a
 * comparison (HU-046): approvals per item and the choice of variants. Every
 * action rejects with the API error so the caller can show it in place.
 */
export interface ComparisonControls {
  approvals: OfferApproval[];
  variantItems: VariantChoiceItem[];
  approve: (
    itemId: string,
    publicationId: string,
    confirmNotEquivalent: boolean,
  ) => Promise<void>;
  revoke: (itemId: string, publicationId: string) => Promise<void>;
  chooseVariants: (itemId: string, variantIds: string[]) => Promise<void>;
  clearVariants: (itemId: string) => Promise<void>;
}
