-- CreateEnum
CREATE TYPE "ProductListStatus" AS ENUM ('UPLOADED', 'PROCESSING', 'READY_FOR_REVIEW', 'FAILED', 'CONFIRMED');

-- CreateEnum
CREATE TYPE "ListFileFormat" AS ENUM ('XLSX', 'CSV', 'PDF', 'JPG', 'PNG', 'WEBP', 'TEXT');

-- CreateEnum
CREATE TYPE "ListItemSource" AS ENUM ('EXTRACTED', 'MANUAL');

-- CreateTable
CREATE TABLE "product_lists" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "status" "ProductListStatus" NOT NULL,
    "format" "ListFileFormat" NOT NULL,
    "originalFilename" TEXT,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "activeRequestId" UUID,
    "processingToken" UUID,
    "processingStartedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "progressDone" INTEGER,
    "progressTotal" INTEGER,
    "progressUnit" TEXT,
    "failureCode" TEXT,
    "failureReference" TEXT,
    "notices" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_list_items" (
    "id" UUID NOT NULL,
    "listId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "source" "ListItemSource" NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "quantity" DECIMAL(14,6),
    "unit" TEXT,
    "brand" TEXT,
    "code" TEXT,
    "presentation" JSONB NOT NULL DEFAULT '{}',
    "reasons" JSONB NOT NULL DEFAULT '[]',
    "extracted" JSONB,
    "evidence" JSONB,
    "deletedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_list_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_list_warnings" (
    "id" UUID NOT NULL,
    "listId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "page" INTEGER,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_list_warnings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_list_versions" (
    "id" UUID NOT NULL,
    "listId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "itemCount" INTEGER NOT NULL,
    "confirmedAt" TIMESTAMP(3) NOT NULL,
    "searchedAt" TIMESTAMP(3),

    CONSTRAINT "product_list_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_list_version_items" (
    "id" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "source" "ListItemSource" NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(14,6),
    "unit" TEXT,
    "brand" TEXT,
    "code" TEXT,
    "presentation" JSONB NOT NULL DEFAULT '{}',
    "reasons" JSONB NOT NULL DEFAULT '[]',
    "extracted" JSONB,
    "evidence" JSONB,
    "search" JSONB,
    "searchedAt" TIMESTAMP(3),

    CONSTRAINT "product_list_version_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "list_processing_requests" (
    "id" UUID NOT NULL,
    "listId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enqueuedAt" TIMESTAMP(3),

    CONSTRAINT "list_processing_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "storage_deletions" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "storage_deletions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "product_lists_storageKey_key" ON "product_lists"("storageKey");

-- CreateIndex
CREATE INDEX "product_lists_ownerId_updatedAt_idx" ON "product_lists"("ownerId", "updatedAt" DESC);

-- CreateIndex
CREATE INDEX "product_lists_status_processingStartedAt_idx" ON "product_lists"("status", "processingStartedAt");

-- CreateIndex
CREATE INDEX "product_list_items_listId_position_idx" ON "product_list_items"("listId", "position");

-- CreateIndex
CREATE INDEX "product_list_warnings_listId_idx" ON "product_list_warnings"("listId");

-- CreateIndex
CREATE UNIQUE INDEX "product_list_versions_listId_number_key" ON "product_list_versions"("listId", "number");

-- CreateIndex
CREATE INDEX "product_list_version_items_versionId_position_idx" ON "product_list_version_items"("versionId", "position");

-- CreateIndex
CREATE INDEX "list_processing_requests_enqueuedAt_createdAt_idx" ON "list_processing_requests"("enqueuedAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "storage_deletions_key_key" ON "storage_deletions"("key");

-- AddForeignKey
ALTER TABLE "product_lists" ADD CONSTRAINT "product_lists_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_list_items" ADD CONSTRAINT "product_list_items_listId_fkey" FOREIGN KEY ("listId") REFERENCES "product_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_list_warnings" ADD CONSTRAINT "product_list_warnings_listId_fkey" FOREIGN KEY ("listId") REFERENCES "product_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_list_versions" ADD CONSTRAINT "product_list_versions_listId_fkey" FOREIGN KEY ("listId") REFERENCES "product_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_list_version_items" ADD CONSTRAINT "product_list_version_items_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "product_list_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- HU-020: a quantity is a positive number up to 100.000, or unknown (never 1).
ALTER TABLE "product_list_items"
  ADD CONSTRAINT "product_list_items_quantity_range"
  CHECK ("quantity" IS NULL OR ("quantity" > 0 AND "quantity" <= 100000)),
  ADD CONSTRAINT "product_list_items_version_positive" CHECK ("version" >= 1);

ALTER TABLE "product_list_version_items"
  ADD CONSTRAINT "product_list_version_items_quantity_range"
  CHECK ("quantity" IS NULL OR ("quantity" > 0 AND "quantity" <= 100000));

-- HU-021/HU-022: a confirmed version is immutable. Only the search results of
-- an item (and when the version was searched) may change; the content, the
-- evidence and the confirmation date never do, whoever issues the UPDATE.
-- DELETE stays allowed: deleting a list removes all its versions (HU-022).
CREATE FUNCTION "reject_list_version_item_change"() RETURNS trigger AS $$
BEGIN
  IF (NEW."versionId", NEW."position", NEW."source", NEW."description",
      NEW."quantity", NEW."unit", NEW."brand", NEW."code",
      NEW."presentation", NEW."reasons", NEW."extracted", NEW."evidence")
     IS DISTINCT FROM
     (OLD."versionId", OLD."position", OLD."source", OLD."description",
      OLD."quantity", OLD."unit", OLD."brand", OLD."code",
      OLD."presentation", OLD."reasons", OLD."extracted", OLD."evidence") THEN
    RAISE EXCEPTION 'product_list_version_items content is immutable'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "product_list_version_items_immutable"
  BEFORE UPDATE ON "product_list_version_items"
  FOR EACH ROW EXECUTE FUNCTION "reject_list_version_item_change"();

CREATE FUNCTION "reject_list_version_change"() RETURNS trigger AS $$
BEGIN
  IF (NEW."listId", NEW."number", NEW."itemCount", NEW."confirmedAt")
     IS DISTINCT FROM
     (OLD."listId", OLD."number", OLD."itemCount", OLD."confirmedAt") THEN
    RAISE EXCEPTION 'product_list_versions is immutable once confirmed'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "product_list_versions_immutable"
  BEFORE UPDATE ON "product_list_versions"
  FOR EACH ROW EXECUTE FUNCTION "reject_list_version_change"();
