-- CreateEnum
CREATE TYPE "SupplierKind" AS ENUM ('ASSOCIATE', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "SupplierStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "SourceKind" AS ENUM ('SHOPIFY', 'WOOCOMMERCE', 'PUBLIC', 'FILE_IMPORT');

-- CreateEnum
CREATE TYPE "SyncRunStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED', 'PARTIAL');

-- CreateEnum
CREATE TYPE "PublicationStatus" AS ENUM ('ACTIVE', 'MISSING_AT_SOURCE', 'NOT_CURRENT', 'INVALID');

-- CreateEnum
CREATE TYPE "BaseUnit" AS ENUM ('G', 'ML', 'MM', 'UNIT');

-- CreateEnum
CREATE TYPE "BrandMatch" AS ENUM ('NORMALIZED', 'UNNORMALIZED');

-- CreateEnum
CREATE TYPE "NeedsReviewReason" AS ENUM ('UNKNOWN_PACK_SIZE', 'AMBIGUOUS_PRESENTATION');

-- CreateEnum
CREATE TYPE "PriceBasis" AS ENUM ('PACK');

-- CreateEnum
CREATE TYPE "TaxStatus" AS ENUM ('INCLUDED', 'EXCLUDED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "StockState" AS ENUM ('IN_STOCK', 'OUT_OF_STOCK', 'UNKNOWN');

-- CreateTable
CREATE TABLE "suppliers" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "SupplierKind" NOT NULL,
    "status" "SupplierStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sources" (
    "id" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "SourceKind" NOT NULL,
    "isPrivateIntegration" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_runs" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "status" "SyncRunStatus" NOT NULL DEFAULT 'RUNNING',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "complete" BOOLEAN NOT NULL DEFAULT false,
    "itemsSeen" INTEGER NOT NULL DEFAULT 0,
    "created" INTEGER NOT NULL DEFAULT 0,
    "updated" INTEGER NOT NULL DEFAULT 0,
    "unchanged" INTEGER NOT NULL DEFAULT 0,
    "invalid" INTEGER NOT NULL DEFAULT 0,
    "versions" INTEGER NOT NULL DEFAULT 0,
    "missing" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,

    CONSTRAINT "sync_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brands" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "brands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "brand_aliases" (
    "id" UUID NOT NULL,
    "brandId" UUID NOT NULL,
    "alias" TEXT NOT NULL,
    "aliasKey" TEXT NOT NULL,

    CONSTRAINT "brand_aliases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publications" (
    "id" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "externalId" TEXT NOT NULL,
    "status" "PublicationStatus" NOT NULL,
    "invalidReason" TEXT,
    "sku" TEXT,
    "url" TEXT,
    "title" TEXT,
    "brandRaw" TEXT,
    "contentHash" TEXT NOT NULL,
    "firstImportedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "lastSeenRunId" UUID,
    "normalizerVersion" TEXT NOT NULL,
    "brandMatch" "BrandMatch" NOT NULL,
    "brandId" UUID,
    "packType" TEXT,
    "unitsPerPack" INTEGER,
    "unitType" TEXT,
    "contentPerUnit" DECIMAL(24,8),
    "contentUnit" "BaseUnit",
    "needsReview" "NeedsReviewReason"[],
    "overrideBrandId" UUID,
    "overridePackType" TEXT,
    "overrideUnitsPerPack" INTEGER,
    "overrideUnitType" TEXT,
    "overrideContentPerUnit" DECIMAL(24,8),
    "overrideContentUnit" "BaseUnit",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "publications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publication_versions" (
    "id" UUID NOT NULL,
    "publicationId" UUID NOT NULL,
    "syncRunId" UUID NOT NULL,
    "contentHash" TEXT NOT NULL,
    "raw" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "publication_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offers" (
    "id" UUID NOT NULL,
    "publicationId" UUID NOT NULL,
    "price" DECIMAL(24,6),
    "currency" TEXT,
    "currencyDeclared" TEXT,
    "priceBasis" "PriceBasis" NOT NULL DEFAULT 'PACK',
    "taxStatus" "TaxStatus" NOT NULL DEFAULT 'UNKNOWN',
    "stockReported" TEXT,
    "stockState" "StockState" NOT NULL DEFAULT 'UNKNOWN',
    "shipping" TEXT,
    "verifiedAt" TIMESTAMP(3) NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offer_history" (
    "id" UUID NOT NULL,
    "offerId" UUID NOT NULL,
    "syncRunId" UUID,
    "price" DECIMAL(24,6),
    "currency" TEXT,
    "taxStatus" "TaxStatus" NOT NULL,
    "stockReported" TEXT,
    "stockState" "StockState" NOT NULL,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "validTo" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "offer_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sources_supplierId_idx" ON "sources"("supplierId");

-- CreateIndex
CREATE INDEX "sync_runs_sourceId_startedAt_idx" ON "sync_runs"("sourceId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "brands_slug_key" ON "brands"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "brand_aliases_aliasKey_key" ON "brand_aliases"("aliasKey");

-- CreateIndex
CREATE INDEX "brand_aliases_brandId_idx" ON "brand_aliases"("brandId");

-- CreateIndex
CREATE INDEX "publications_supplierId_status_idx" ON "publications"("supplierId", "status");

-- CreateIndex
CREATE INDEX "publications_sourceId_status_lastSeenRunId_idx" ON "publications"("sourceId", "status", "lastSeenRunId");

-- CreateIndex
CREATE UNIQUE INDEX "publications_sourceId_externalId_key" ON "publications"("sourceId", "externalId");

-- CreateIndex
CREATE INDEX "publication_versions_publicationId_createdAt_idx" ON "publication_versions"("publicationId", "createdAt");

-- CreateIndex
CREATE INDEX "publication_versions_syncRunId_idx" ON "publication_versions"("syncRunId");

-- CreateIndex
CREATE UNIQUE INDEX "offers_publicationId_key" ON "offers"("publicationId");

-- CreateIndex
CREATE INDEX "offer_history_offerId_validTo_idx" ON "offer_history"("offerId", "validTo");

-- AddForeignKey
ALTER TABLE "sources" ADD CONSTRAINT "sources_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_runs" ADD CONSTRAINT "sync_runs_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "brand_aliases" ADD CONSTRAINT "brand_aliases_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "brands"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publications" ADD CONSTRAINT "publications_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publications" ADD CONSTRAINT "publications_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publications" ADD CONSTRAINT "publications_lastSeenRunId_fkey" FOREIGN KEY ("lastSeenRunId") REFERENCES "sync_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publications" ADD CONSTRAINT "publications_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publications" ADD CONSTRAINT "publications_overrideBrandId_fkey" FOREIGN KEY ("overrideBrandId") REFERENCES "brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publication_versions" ADD CONSTRAINT "publication_versions_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "publications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publication_versions" ADD CONSTRAINT "publication_versions_syncRunId_fkey" FOREIGN KEY ("syncRunId") REFERENCES "sync_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offers" ADD CONSTRAINT "offers_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "publications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_history" ADD CONSTRAINT "offer_history_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "offers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_history" ADD CONSTRAINT "offer_history_syncRunId_fkey" FOREIGN KEY ("syncRunId") REFERENCES "sync_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Data integrity checks (defense in depth; the application enforces them too).
ALTER TABLE "publications"
  ADD CONSTRAINT "publications_units_per_pack_positive"
  CHECK ("unitsPerPack" IS NULL OR "unitsPerPack" > 0),
  ADD CONSTRAINT "publications_override_units_per_pack_positive"
  CHECK ("overrideUnitsPerPack" IS NULL OR "overrideUnitsPerPack" > 0);

ALTER TABLE "offers"
  ADD CONSTRAINT "offers_price_positive_or_unknown"
  CHECK ("price" IS NULL OR "price" > 0),
  ADD CONSTRAINT "offers_currency_iso_shape"
  CHECK ("currency" IS NULL OR "currency" ~ '^[A-Z]{3}$');

-- HU-024: the original content is immutable. Versions can be appended only;
-- any UPDATE or DELETE is rejected, whoever issues it. (TRUNCATE is an
-- administrative operation and is deliberately not intercepted.)
CREATE FUNCTION "reject_publication_version_mutation"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'publication_versions is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "publication_versions_immutable"
  BEFORE UPDATE OR DELETE ON "publication_versions"
  FOR EACH ROW EXECUTE FUNCTION "reject_publication_version_mutation"();
