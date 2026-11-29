-- CreateEnum
CREATE TYPE "VersionSearchStatus" AS ENUM ('PENDING', 'RUNNING', 'DONE', 'PARTIAL', 'FAILED');

-- CreateEnum
CREATE TYPE "ItemSearchStatus" AS ENUM ('PENDING', 'DONE', 'FAILED');

-- AlterTable
ALTER TABLE "product_list_version_items" ADD COLUMN     "searchStatus" "ItemSearchStatus" NOT NULL DEFAULT 'PENDING';

-- AlterTable
ALTER TABLE "product_list_versions" ADD COLUMN     "searchActiveRequestId" UUID,
ADD COLUMN     "searchAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "searchFailureReference" TEXT,
ADD COLUMN     "searchStartedAt" TIMESTAMP(3),
ADD COLUMN     "searchStatus" "VersionSearchStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "searchToken" UUID;

-- CreateTable
CREATE TABLE "version_search_requests" (
    "id" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enqueuedAt" TIMESTAMP(3),

    CONSTRAINT "version_search_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "version_search_requests_enqueuedAt_createdAt_idx" ON "version_search_requests"("enqueuedAt", "createdAt");

-- Searches that already ran (before this migration the search was synchronous)
-- are real results: mark them DONE. Errors stay PENDING so they are searched
-- again instead of showing as "no results".
UPDATE "product_list_version_items" SET "searchStatus" = 'DONE'
  WHERE "search" IS NOT NULL AND "search"->>'outcome' <> 'ERROR';
UPDATE "product_list_versions" v SET "searchStatus" = 'DONE'
  WHERE NOT EXISTS (
    SELECT 1 FROM "product_list_version_items" i
      WHERE i."versionId" = v."id" AND i."searchStatus" <> 'DONE');

