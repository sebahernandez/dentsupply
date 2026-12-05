-- CreateEnum
CREATE TYPE "ComparisonStrategy" AS ENUM ('MIN_COST', 'MIN_SUPPLIERS');

-- CreateEnum
CREATE TYPE "ComparisonApprovalLevel" AS ENUM ('POSSIBLE', 'ALTERNATIVE', 'UNCLASSIFIED');

-- CreateTable
CREATE TABLE "comparison_runs" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "listId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "versionSearchStatus" "VersionSearchStatus" NOT NULL,
    "items" JSONB NOT NULL,
    "strategies" JSONB NOT NULL,
    "approvalsUsed" JSONB NOT NULL,
    "warnings" JSONB NOT NULL,
    "summary" JSONB NOT NULL,

    CONSTRAINT "comparison_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comparison_approvals" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "publicationId" UUID NOT NULL,
    "level" "ComparisonApprovalLevel" NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comparison_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comparison_selections" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "startStrategy" "ComparisonStrategy" NOT NULL,
    "picks" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comparison_selections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rfq_drafts" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "supplierName" TEXT NOT NULL,
    "itemIds" JSONB NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "selectionChanged" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rfq_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rfq_draft_opens" (
    "id" UUID NOT NULL,
    "draftId" UUID NOT NULL,
    "channelKind" "ContactChannelKind" NOT NULL,
    "withoutText" BOOLEAN NOT NULL DEFAULT false,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rfq_draft_opens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "comparison_runs_listId_createdAt_idx" ON "comparison_runs"("listId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "comparison_runs_versionId_ownerId_idx" ON "comparison_runs"("versionId", "ownerId");

-- CreateIndex
CREATE INDEX "comparison_approvals_versionId_idx" ON "comparison_approvals"("versionId");

-- CreateIndex
CREATE UNIQUE INDEX "comparison_approvals_itemId_publicationId_key" ON "comparison_approvals"("itemId", "publicationId");

-- CreateIndex
CREATE UNIQUE INDEX "comparison_selections_runId_key" ON "comparison_selections"("runId");

-- CreateIndex
CREATE INDEX "rfq_drafts_ownerId_idx" ON "rfq_drafts"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "rfq_drafts_runId_supplierId_key" ON "rfq_drafts"("runId", "supplierId");

-- CreateIndex
CREATE INDEX "rfq_draft_opens_draftId_openedAt_idx" ON "rfq_draft_opens"("draftId", "openedAt");

-- AddForeignKey
ALTER TABLE "comparison_runs" ADD CONSTRAINT "comparison_runs_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comparison_runs" ADD CONSTRAINT "comparison_runs_listId_fkey" FOREIGN KEY ("listId") REFERENCES "product_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comparison_runs" ADD CONSTRAINT "comparison_runs_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "product_list_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comparison_approvals" ADD CONSTRAINT "comparison_approvals_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comparison_approvals" ADD CONSTRAINT "comparison_approvals_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "product_list_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comparison_approvals" ADD CONSTRAINT "comparison_approvals_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "product_list_version_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comparison_selections" ADD CONSTRAINT "comparison_selections_runId_fkey" FOREIGN KEY ("runId") REFERENCES "comparison_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comparison_selections" ADD CONSTRAINT "comparison_selections_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_drafts" ADD CONSTRAINT "rfq_drafts_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_drafts" ADD CONSTRAINT "rfq_drafts_runId_fkey" FOREIGN KEY ("runId") REFERENCES "comparison_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_draft_opens" ADD CONSTRAINT "rfq_draft_opens_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "rfq_drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "comparison_selections"
  ADD CONSTRAINT "comparison_selections_version_positive" CHECK ("version" >= 1);

-- HU-050: a run is a fixed copy, computed once inside the request that created
-- it. No UPDATE may change it, whoever issues it. DELETE stays allowed: the
-- owner deletes runs, and deleting a list removes them with it.
CREATE FUNCTION "reject_comparison_run_change"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'comparison_runs is immutable'
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "comparison_runs_immutable"
  BEFORE UPDATE ON "comparison_runs"
  FOR EACH ROW EXECUTE FUNCTION "reject_comparison_run_change"();

-- HU-046/HU-047/HU-048: the owner of an approval, selection or draft is the
-- owner of the version/run it hangs from (defence in depth next to the API's
-- per-owner queries).
CREATE FUNCTION "check_comparison_child_owner"() RETURNS trigger AS $$
DECLARE
  parent_owner uuid;
BEGIN
  IF TG_TABLE_NAME = 'comparison_approvals' THEN
    SELECT l."ownerId" INTO parent_owner
      FROM "product_list_versions" v JOIN "product_lists" l ON l."id" = v."listId"
      WHERE v."id" = NEW."versionId";
  ELSE
    SELECT "ownerId" INTO parent_owner FROM "comparison_runs" WHERE "id" = NEW."runId";
  END IF;
  IF parent_owner IS DISTINCT FROM NEW."ownerId" THEN
    RAISE EXCEPTION '% must belong to the owner of its parent', TG_TABLE_NAME
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "comparison_approvals_owner"
  BEFORE INSERT ON "comparison_approvals"
  FOR EACH ROW EXECUTE FUNCTION "check_comparison_child_owner"();
CREATE TRIGGER "comparison_selections_owner"
  BEFORE INSERT ON "comparison_selections"
  FOR EACH ROW EXECUTE FUNCTION "check_comparison_child_owner"();
CREATE TRIGGER "rfq_drafts_owner"
  BEFORE INSERT ON "rfq_drafts"
  FOR EACH ROW EXECUTE FUNCTION "check_comparison_child_owner"();
