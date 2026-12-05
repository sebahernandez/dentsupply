-- HU-053: items a sync run could not process (identifier or URL + code).
CREATE TABLE "sync_run_item_errors" (
    "id" UUID NOT NULL,
    "syncRunId" UUID NOT NULL,
    "ref" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_run_item_errors_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "sync_run_item_errors_syncRunId_idx" ON "sync_run_item_errors"("syncRunId");

ALTER TABLE "sync_run_item_errors" ADD CONSTRAINT "sync_run_item_errors_syncRunId_fkey" FOREIGN KEY ("syncRunId") REFERENCES "sync_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- HU-055: weekly aggregated analytics. Counters only.
CREATE TABLE "analytics_weeks" (
    "weekStart" DATE NOT NULL,
    "incomplete" BOOLEAN NOT NULL DEFAULT false,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "analytics_weeks_pkey" PRIMARY KEY ("weekStart")
);

CREATE TABLE "publication_week_stats" (
    "publicationId" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "weekStart" DATE NOT NULL,
    "appearances" INTEGER NOT NULL,
    "distinctPeople" INTEGER NOT NULL,

    CONSTRAINT "publication_week_stats_pkey" PRIMARY KEY ("publicationId","weekStart")
);

CREATE INDEX "publication_week_stats_supplierId_weekStart_idx" ON "publication_week_stats"("supplierId", "weekStart");

CREATE TABLE "supplier_week_stats" (
    "supplierId" UUID NOT NULL,
    "weekStart" DATE NOT NULL,
    "appearances" INTEGER NOT NULL,
    "distinctPeople" INTEGER NOT NULL,

    CONSTRAINT "supplier_week_stats_pkey" PRIMARY KEY ("supplierId","weekStart")
);

ALTER TABLE "publication_week_stats" ADD CONSTRAINT "publication_week_stats_publicationId_fkey" FOREIGN KEY ("publicationId") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "supplier_week_stats" ADD CONSTRAINT "supplier_week_stats_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- HU-059: audit events are immutable. The only change allowed is anonymizing
-- the actor (actorUserId -> NULL), which the foreign key's ON DELETE SET NULL
-- performs when an account is deleted. TRUNCATE (test resets) is not a row
-- operation and is not affected.
CREATE FUNCTION "reject_audit_event_change"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD."actorUserId" IS NOT NULL
     AND NEW."actorUserId" IS NULL
     AND NEW."id" = OLD."id"
     AND NEW."action" = OLD."action"
     AND NEW."result" = OLD."result"
     AND NEW."targetType" IS NOT DISTINCT FROM OLD."targetType"
     AND NEW."targetId" IS NOT DISTINCT FROM OLD."targetId"
     AND NEW."createdAt" = OLD."createdAt"
     AND NEW."metadata"::text = OLD."metadata"::text THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_events is append-only'
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "audit_events_immutable"
  BEFORE UPDATE OR DELETE ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION "reject_audit_event_change"();
