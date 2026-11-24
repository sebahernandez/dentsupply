-- CreateEnum
CREATE TYPE "MatchLevel" AS ENUM ('EXACT', 'POSSIBLE');

-- CreateEnum
CREATE TYPE "LinkOrigin" AS ENUM ('AUTO', 'MANUAL');

-- CreateEnum
CREATE TYPE "MatchOutcome" AS ENUM ('LINKED', 'UNCLASSIFIED', 'REVIEW');

-- CreateEnum
CREATE TYPE "MatchReviewReason" AS ENUM ('IDENTIFIER_CONFLICT', 'TIE');

-- CreateEnum
CREATE TYPE "IdentifierKind" AS ENUM ('GTIN', 'MANUFACTURER_CODE');

-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('CATALOG_REVIEWER');

-- AlterTable
ALTER TABLE "publications" ADD COLUMN     "gtin" TEXT,
ADD COLUMN     "manufacturerCode" TEXT,
ADD COLUMN     "reviewResolved" "NeedsReviewReason"[] DEFAULT ARRAY[]::"NeedsReviewReason"[];

-- CreateTable
CREATE TABLE "canonical_categories" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "attributes" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "canonical_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "canonical_products" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "brandId" UUID NOT NULL,
    "productLine" TEXT NOT NULL,
    "lineAliases" TEXT[],
    "categoryId" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "canonical_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "canonical_variants" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "productId" UUID NOT NULL,
    "attributes" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "canonical_variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "variant_identifiers" (
    "id" UUID NOT NULL,
    "variantId" UUID NOT NULL,
    "kind" "IdentifierKind" NOT NULL,
    "scope" TEXT NOT NULL,
    "value" TEXT NOT NULL,

    CONSTRAINT "variant_identifiers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publication_match_links" (
    "id" UUID NOT NULL,
    "publicationId" UUID NOT NULL,
    "variantId" UUID,
    "level" "MatchLevel",
    "origin" "LinkOrigin" NOT NULL,
    "evidence" JSONB NOT NULL,
    "rulesVersion" TEXT NOT NULL,
    "reason" TEXT,
    "decidedByUserId" UUID,
    "validFrom" TIMESTAMP(3) NOT NULL,
    "validTo" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "publication_match_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publication_match_states" (
    "publicationId" UUID NOT NULL,
    "outcome" "MatchOutcome" NOT NULL,
    "reasons" "MatchReviewReason"[],
    "detail" JSONB NOT NULL,
    "rulesVersion" TEXT NOT NULL,
    "evaluatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "publication_match_states_pkey" PRIMARY KEY ("publicationId")
);

-- CreateTable
CREATE TABLE "match_reports" (
    "id" UUID NOT NULL,
    "publicationId" UUID NOT NULL,
    "reporterUserId" UUID NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "match_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_role_assignments" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "PlatformRole" NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_role_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "canonical_categories_key_key" ON "canonical_categories"("key");

-- CreateIndex
CREATE UNIQUE INDEX "canonical_products_key_key" ON "canonical_products"("key");

-- CreateIndex
CREATE INDEX "canonical_products_categoryId_idx" ON "canonical_products"("categoryId");

-- CreateIndex
CREATE INDEX "canonical_products_brandId_idx" ON "canonical_products"("brandId");

-- CreateIndex
CREATE UNIQUE INDEX "canonical_variants_key_key" ON "canonical_variants"("key");

-- CreateIndex
CREATE INDEX "canonical_variants_productId_idx" ON "canonical_variants"("productId");

-- CreateIndex
CREATE INDEX "variant_identifiers_variantId_idx" ON "variant_identifiers"("variantId");

-- CreateIndex
CREATE UNIQUE INDEX "variant_identifiers_kind_scope_value_key" ON "variant_identifiers"("kind", "scope", "value");

-- CreateIndex
CREATE INDEX "publication_match_links_publicationId_validFrom_idx" ON "publication_match_links"("publicationId", "validFrom");

-- CreateIndex
CREATE INDEX "publication_match_links_variantId_idx" ON "publication_match_links"("variantId");

-- CreateIndex
CREATE INDEX "match_reports_publicationId_resolvedAt_idx" ON "match_reports"("publicationId", "resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX "platform_role_assignments_userId_role_key" ON "platform_role_assignments"("userId", "role");

-- AddForeignKey
ALTER TABLE "canonical_products" ADD CONSTRAINT "canonical_products_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "canonical_products" ADD CONSTRAINT "canonical_products_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "canonical_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "canonical_variants" ADD CONSTRAINT "canonical_variants_productId_fkey" FOREIGN KEY ("productId") REFERENCES "canonical_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "variant_identifiers" ADD CONSTRAINT "variant_identifiers_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "canonical_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publication_match_links" ADD CONSTRAINT "publication_match_links_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "publications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publication_match_links" ADD CONSTRAINT "publication_match_links_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "canonical_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publication_match_links" ADD CONSTRAINT "publication_match_links_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publication_match_states" ADD CONSTRAINT "publication_match_states_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_reports" ADD CONSTRAINT "match_reports_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "match_reports" ADD CONSTRAINT "match_reports_reporterUserId_fkey" FOREIGN KEY ("reporterUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_role_assignments" ADD CONSTRAINT "platform_role_assignments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- HU-026: a publication has at most ONE current link, whatever the number of
-- concurrent matching runs or reviewer corrections. Closed links (validTo set)
-- are the history and are unrestricted.
CREATE UNIQUE INDEX "publication_match_links_one_current"
  ON "publication_match_links" ("publicationId")
  WHERE "validTo" IS NULL;

-- A link either points to a variant with a level, or it is the manual
-- "unclassified" decision (no variant, no level).
ALTER TABLE "publication_match_links"
  ADD CONSTRAINT "publication_match_links_variant_level"
  CHECK (("variantId" IS NULL) = ("level" IS NULL)),
  ADD CONSTRAINT "publication_match_links_interval"
  CHECK ("validTo" IS NULL OR "validTo" >= "validFrom"),
  ADD CONSTRAINT "publication_match_links_manual_reason"
  CHECK ("origin" <> 'MANUAL' OR ("reason" IS NOT NULL AND length(btrim("reason")) > 0));

-- HU-029: a professional reports a publication once while the report is open
-- (idempotent under concurrency); once resolved they may report again.
CREATE UNIQUE INDEX "match_reports_one_open_per_user"
  ON "match_reports" ("publicationId", "reporterUserId")
  WHERE "resolvedAt" IS NULL;
