-- AlterTable
ALTER TABLE "comparison_runs" ADD COLUMN     "variantChoicesUsed" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "comparison_variant_choices" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "variantId" UUID NOT NULL,
    "chosenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comparison_variant_choices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "comparison_variant_choices_versionId_idx" ON "comparison_variant_choices"("versionId");

-- CreateIndex
CREATE UNIQUE INDEX "comparison_variant_choices_itemId_variantId_key" ON "comparison_variant_choices"("itemId", "variantId");

-- AddForeignKey
ALTER TABLE "comparison_variant_choices" ADD CONSTRAINT "comparison_variant_choices_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comparison_variant_choices" ADD CONSTRAINT "comparison_variant_choices_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "product_list_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comparison_variant_choices" ADD CONSTRAINT "comparison_variant_choices_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "product_list_version_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- HU-044/HU-046: a variant choice belongs to the owner of its version (same
-- defence in depth as the approvals).
CREATE OR REPLACE FUNCTION "check_comparison_child_owner"() RETURNS trigger AS $$
DECLARE
  parent_owner uuid;
BEGIN
  IF TG_TABLE_NAME IN ('comparison_approvals', 'comparison_variant_choices') THEN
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

CREATE TRIGGER "comparison_variant_choices_owner"
  BEFORE INSERT ON "comparison_variant_choices"
  FOR EACH ROW EXECUTE FUNCTION "check_comparison_child_owner"();
