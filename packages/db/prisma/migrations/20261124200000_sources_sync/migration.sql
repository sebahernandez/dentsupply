-- Slice 7b: sources registry, permission evidence, sync orchestration, provenance and stock.

-- CreateEnum
CREATE TYPE "PermissionBasis" AS ENUM ('WRITTEN_PERMISSION', 'TERMS_AND_ROBOTS');

-- AlterEnum
ALTER TYPE "StockState" ADD VALUE 'BACKORDER';

-- AlterTable
ALTER TABLE "sources" ADD COLUMN     "domain" TEXT,
ADD COLUMN     "statusChangedAt" TIMESTAMP(3),
ADD COLUMN     "statusReason" TEXT,
ADD COLUMN     "syncPolicy" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "sync_runs" ADD COLUMN     "attempt" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "durationMs" INTEGER,
ADD COLUMN     "errorCodes" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "errors" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "failureKind" TEXT;

-- AlterTable
ALTER TABLE "publications" ADD COLUMN     "mapperVersion" TEXT;

-- AlterTable
ALTER TABLE "publication_versions" ADD COLUMN     "apiVersion" TEXT,
ADD COLUMN     "endpoint" TEXT,
ADD COLUMN     "fetchedAt" TIMESTAMP(3),
ADD COLUMN     "mapperVersion" TEXT,
ADD COLUMN     "sourceKind" "SourceKind";

-- AlterTable
ALTER TABLE "offers" ADD COLUMN     "inventoryTracked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "stockQuantity" DECIMAL(24,6);

-- CreateTable
CREATE TABLE "source_permission_evidence" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "basis" "PermissionBasis" NOT NULL,
    "reference" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3) NOT NULL,
    "verifiedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_permission_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_notifications" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "referenceCode" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "recipients" INTEGER NOT NULL,

    CONSTRAINT "staff_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "source_permission_evidence_sourceId_verifiedAt_idx" ON "source_permission_evidence"("sourceId", "verifiedAt");

-- CreateIndex
CREATE UNIQUE INDEX "staff_notifications_referenceCode_key" ON "staff_notifications"("referenceCode");

-- CreateIndex
CREATE INDEX "staff_notifications_sourceId_reason_sentAt_idx" ON "staff_notifications"("sourceId", "reason", "sentAt");

-- CreateIndex
CREATE INDEX "sources_domain_idx" ON "sources"("domain");

-- AddForeignKey
ALTER TABLE "source_permission_evidence" ADD CONSTRAINT "source_permission_evidence_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_permission_evidence" ADD CONSTRAINT "source_permission_evidence_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_notifications" ADD CONSTRAINT "staff_notifications_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- One PUBLIC source per domain (HU-030). A private integration (Shopify,
-- WooCommerce) may share the domain of a PUBLIC source.
CREATE UNIQUE INDEX "sources_public_domain_key"
  ON "sources"("domain")
  WHERE "kind" = 'PUBLIC' AND "domain" IS NOT NULL;

-- Attempts start at 1 and every run records how many items failed.
ALTER TABLE "sync_runs"
  ADD CONSTRAINT "sync_runs_attempt_positive" CHECK ("attempt" >= 1),
  ADD CONSTRAINT "sync_runs_errors_non_negative" CHECK ("errors" >= 0);
