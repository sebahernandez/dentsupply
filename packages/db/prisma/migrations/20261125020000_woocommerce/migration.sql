-- HU-032: incremental syncs of stores without webhooks (WooCommerce) and the
-- single-use connection tokens of the /wc-auth/v1/authorize flow.
ALTER TYPE "SyncRunScope" ADD VALUE 'INCREMENTAL';

CREATE TABLE "woocommerce_connections" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "supplierId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sessionHash" TEXT NOT NULL,
    "storeOrigin" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "outcome" TEXT,
    "sourceId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "woocommerce_connections_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "woocommerce_connections_tokenHash_key" ON "woocommerce_connections"("tokenHash");
CREATE INDEX "woocommerce_connections_expiresAt_idx" ON "woocommerce_connections"("expiresAt");

ALTER TABLE "woocommerce_connections" ADD CONSTRAINT "woocommerce_connections_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
