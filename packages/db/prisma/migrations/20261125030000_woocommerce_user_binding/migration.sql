-- The connection token is bound to the user through a hash, so the table never
-- holds a user next to a supplier. The rows are short-lived (15 minutes), so
-- the existing ones are simply discarded.
DELETE FROM "woocommerce_connections";

ALTER TABLE "woocommerce_connections"
  ADD COLUMN "userHash" TEXT NOT NULL,
  DROP COLUMN "userId";
