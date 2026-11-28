-- Public indexing (HU-033): the staff's URL list of a public source, the
-- instant before which a source that met an access control must not be
-- requested again (Retry-After), and what a stopped public run records.

-- AlterTable
ALTER TABLE "sources" ADD COLUMN "syncNotBefore" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "sync_runs" ADD COLUMN "stopReason" TEXT,
ADD COLUMN "details" JSONB;

-- CreateTable
CREATE TABLE "source_public_urls" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_public_urls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "source_public_urls_sourceId_position_idx" ON "source_public_urls"("sourceId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "source_public_urls_sourceId_url_key" ON "source_public_urls"("sourceId", "url");

-- AddForeignKey
ALTER TABLE "source_public_urls" ADD CONSTRAINT "source_public_urls_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;
