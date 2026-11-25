-- The OAuth state is bound to the user and session through a hash, so the
-- table never holds a user next to a supplier. The rows are short-lived
-- (10 minutes), so the pending ones are simply discarded.
DELETE FROM "shopify_oauth_states";

ALTER TABLE "shopify_oauth_states"
  ADD COLUMN "bindingHash" TEXT NOT NULL,
  DROP COLUMN "userId",
  DROP COLUMN "sessionId";
