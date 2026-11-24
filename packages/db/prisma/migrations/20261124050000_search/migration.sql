-- CreateEnum
CREATE TYPE "ContactChannelKind" AS ENUM ('WHATSAPP', 'EMAIL', 'PHONE', 'PRODUCT_PAGE');

-- CreateTable
CREATE TABLE "supplier_contact_channels" (
    "id" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "kind" "ContactChannelKind" NOT NULL,
    "value" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_contact_channels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "anonymous_visitors" (
    "id" UUID NOT NULL,
    "consumedCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "anonymous_visitors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "anonymous_search_fingerprints" (
    "visitorId" UUID NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "anonymous_search_fingerprints_pkey" PRIMARY KEY ("visitorId","fingerprint")
);

-- CreateTable
CREATE TABLE "anonymous_ip_searches" (
    "id" UUID NOT NULL,
    "ipHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "anonymous_ip_searches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pending_searches" (
    "id" UUID NOT NULL,
    "visitorId" UUID NOT NULL,
    "queryText" TEXT NOT NULL,
    "filters" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pending_searches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "search_history_entries" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "queryText" TEXT NOT NULL,
    "filters" JSONB NOT NULL DEFAULT '{}',
    "resultCount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "search_history_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supplier_contact_channels_supplierId_idx" ON "supplier_contact_channels"("supplierId");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_contact_channels_supplierId_kind_value_key" ON "supplier_contact_channels"("supplierId", "kind", "value");

-- CreateIndex
CREATE INDEX "anonymous_ip_searches_ipHash_createdAt_idx" ON "anonymous_ip_searches"("ipHash", "createdAt");

-- CreateIndex
CREATE INDEX "anonymous_ip_searches_createdAt_idx" ON "anonymous_ip_searches"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "pending_searches_visitorId_key" ON "pending_searches"("visitorId");

-- CreateIndex
CREATE INDEX "pending_searches_expiresAt_idx" ON "pending_searches"("expiresAt");

-- CreateIndex
CREATE INDEX "search_history_entries_userId_createdAt_idx" ON "search_history_entries"("userId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "supplier_contact_channels" ADD CONSTRAINT "supplier_contact_channels_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "anonymous_search_fingerprints" ADD CONSTRAINT "anonymous_search_fingerprints_visitorId_fkey" FOREIGN KEY ("visitorId") REFERENCES "anonymous_visitors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pending_searches" ADD CONSTRAINT "pending_searches_visitorId_fkey" FOREIGN KEY ("visitorId") REFERENCES "anonymous_visitors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "search_history_entries" ADD CONSTRAINT "search_history_entries_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Search text matching (HU-003): PostgreSQL only, no external search engine.
-- ---------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- unaccent() is only STABLE, so it cannot back an index. Pinning the
-- dictionary by name makes this wrapper safe to declare IMMUTABLE.
CREATE OR REPLACE FUNCTION f_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;

-- Case- and accent-insensitive form used on both sides of every comparison:
-- lower case, no accents, every run of non letters/digits is one space.
CREATE OR REPLACE FUNCTION search_fold(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT btrim(regexp_replace(public.f_unaccent(lower($1)), '[^[:alnum:]]+', ' ', 'g')) $$;

-- Identifier comparison form (SKU, GTIN, manufacturer code): upper-case letters
-- and digits only, so "ej-flow a2" equals "EJFLOWA2".
CREATE OR REPLACE FUNCTION search_code_key(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT regexp_replace(upper(public.f_unaccent($1)), '[^A-Z0-9]', '', 'g') $$;

CREATE INDEX "publications_title_trgm"
  ON "publications" USING gin (public.search_fold("title") gin_trgm_ops);
CREATE INDEX "publications_brandRaw_trgm"
  ON "publications" USING gin (public.search_fold("brandRaw") gin_trgm_ops);
CREATE INDEX "canonical_products_name_trgm"
  ON "canonical_products" USING gin (public.search_fold("name") gin_trgm_ops);
CREATE INDEX "canonical_products_productLine_trgm"
  ON "canonical_products" USING gin (public.search_fold("productLine") gin_trgm_ops);
CREATE INDEX "brands_name_trgm"
  ON "brands" USING gin (public.search_fold("name") gin_trgm_ops);

-- Searchable publications only (HU-004): a partial index keeps it small.
CREATE INDEX "publications_active_idx"
  ON "publications" ("id") WHERE "status" = 'ACTIVE';

-- HU-001: a visitor can never have a negative or more-than-quota counter.
ALTER TABLE "anonymous_visitors"
  ADD CONSTRAINT "anonymous_visitors_consumed_range"
  CHECK ("consumedCount" >= 0 AND "consumedCount" <= 2);
