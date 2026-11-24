-- HU-028: a price whose format cannot be read without guessing is stored as
-- unknown and the publication is flagged for review.
ALTER TYPE "NeedsReviewReason" ADD VALUE 'AMBIGUOUS_PRICE';
