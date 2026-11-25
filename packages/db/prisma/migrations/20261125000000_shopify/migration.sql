-- CreateEnum
CREATE TYPE "SyncRunScope" AS ENUM ('FULL', 'PRODUCT');

-- AlterTable
ALTER TABLE "sync_runs" ADD COLUMN     "scope" "SyncRunScope" NOT NULL DEFAULT 'FULL';

-- CreateTable
CREATE TABLE "shopify_apps" (
    "id" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "clientId" TEXT NOT NULL,
    "clientSecretCiphertext" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shopify_apps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shopify_oauth_states" (
    "id" UUID NOT NULL,
    "stateHash" TEXT NOT NULL,
    "supplierId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "sessionId" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shopify_oauth_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_deliveries" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "webhook_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_resource_markers" (
    "sourceId" UUID NOT NULL,
    "resourceKey" TEXT NOT NULL,
    "lastTriggeredAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "webhook_resource_markers_pkey" PRIMARY KEY ("sourceId","resourceKey")
);

-- CreateTable
CREATE TABLE "shopify_refresh_requests" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "triggeredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enqueuedAt" TIMESTAMP(3),

    CONSTRAINT "shopify_refresh_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "shopify_apps_supplierId_key" ON "shopify_apps"("supplierId");

-- CreateIndex
CREATE UNIQUE INDEX "shopify_oauth_states_stateHash_key" ON "shopify_oauth_states"("stateHash");

-- CreateIndex
CREATE INDEX "shopify_oauth_states_expiresAt_idx" ON "shopify_oauth_states"("expiresAt");

-- CreateIndex
CREATE INDEX "webhook_deliveries_expiresAt_idx" ON "webhook_deliveries"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_deliveries_sourceId_deliveryId_key" ON "webhook_deliveries"("sourceId", "deliveryId");

-- CreateIndex
CREATE INDEX "shopify_refresh_requests_enqueuedAt_createdAt_idx" ON "shopify_refresh_requests"("enqueuedAt", "createdAt");

-- AddForeignKey
ALTER TABLE "shopify_apps" ADD CONSTRAINT "shopify_apps_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shopify_oauth_states" ADD CONSTRAINT "shopify_oauth_states_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "webhook_resource_markers" ADD CONSTRAINT "webhook_resource_markers_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shopify_refresh_requests" ADD CONSTRAINT "shopify_refresh_requests_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A refresh of the same resource that is still waiting is not duplicated.
CREATE UNIQUE INDEX "shopify_refresh_requests_pending_key"
  ON "shopify_refresh_requests"("sourceId", "kind", "resourceId")
  WHERE "enqueuedAt" IS NULL;
