-- Slice 7a: account types, supplier requests, memberships, subscriptions.

-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('PROFESSIONAL', 'SUPPLIER');

-- CreateEnum
CREATE TYPE "SourceStatus" AS ENUM ('PENDING_VERIFICATION', 'ACTIVE', 'PAUSED', 'SUSPENDED', 'REVOKED');

-- CreateEnum
CREATE TYPE "SupplierPlatform" AS ENUM ('SHOPIFY', 'WOOCOMMERCE', 'OTHER', 'NONE');

-- CreateEnum
CREATE TYPE "SupplierRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SupplierRole" AS ENUM ('OWNER', 'MANAGER', 'VIEWER');

-- CreateEnum
CREATE TYPE "SupplierInvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'REVOKED');

-- AlterEnum
ALTER TYPE "PlatformRole" ADD VALUE 'PLATFORM_ADMIN';

-- AlterTable
ALTER TABLE "sources" ADD COLUMN     "status" "SourceStatus" NOT NULL DEFAULT 'ACTIVE';

-- AlterTable
ALTER TABLE "suppliers" ADD COLUMN     "contactName" TEXT,
ADD COLUMN     "contactPhone" TEXT,
ADD COLUMN     "platform" "SupplierPlatform",
ADD COLUMN     "rut" TEXT,
ADD COLUMN     "subscriptionManaged" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "website" TEXT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "accountType" "AccountType";

-- CreateTable
CREATE TABLE "supplier_requests" (
    "id" UUID NOT NULL,
    "requesterId" UUID NOT NULL,
    "legalName" TEXT NOT NULL,
    "rut" TEXT NOT NULL,
    "website" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "contactPhone" TEXT NOT NULL,
    "platform" "SupplierPlatform" NOT NULL,
    "message" TEXT,
    "status" "SupplierRequestStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "decidedAt" TIMESTAMP(3),
    "decidedById" UUID,
    "decisionNote" TEXT,
    "rejectionReason" TEXT,
    "supplierId" UUID,

    CONSTRAINT "supplier_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_memberships" (
    "id" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "SupplierRole" NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_invitations" (
    "id" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "role" "SupplierRole" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "status" "SupplierInvitationStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "invitedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "supplier_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_periods" (
    "id" UUID NOT NULL,
    "supplierId" UUID NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "paymentReference" TEXT NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subscription_reminders" (
    "periodId" UUID NOT NULL,
    "thresholdDays" INTEGER NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscription_reminders_pkey" PRIMARY KEY ("periodId","thresholdDays")
);

-- CreateTable
CREATE TABLE "source_credentials" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "ciphertext" TEXT NOT NULL,
    "keyVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "source_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_requests" (
    "id" UUID NOT NULL,
    "sourceId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enqueuedAt" TIMESTAMP(3),

    CONSTRAINT "sync_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supplier_requests_status_createdAt_idx" ON "supplier_requests"("status", "createdAt");

-- CreateIndex
CREATE INDEX "supplier_requests_requesterId_createdAt_idx" ON "supplier_requests"("requesterId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_memberships_userId_key" ON "supplier_memberships"("userId");

-- CreateIndex
CREATE INDEX "supplier_memberships_supplierId_role_idx" ON "supplier_memberships"("supplierId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_invitations_tokenHash_key" ON "supplier_invitations"("tokenHash");

-- CreateIndex
CREATE INDEX "supplier_invitations_supplierId_status_idx" ON "supplier_invitations"("supplierId", "status");

-- CreateIndex
CREATE INDEX "supplier_invitations_email_idx" ON "supplier_invitations"("email");

-- CreateIndex
CREATE INDEX "subscription_periods_supplierId_startsAt_idx" ON "subscription_periods"("supplierId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "source_credentials_sourceId_key" ON "source_credentials"("sourceId");

-- CreateIndex
CREATE INDEX "sync_requests_enqueuedAt_createdAt_idx" ON "sync_requests"("enqueuedAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_rut_key" ON "suppliers"("rut");

-- AddForeignKey
ALTER TABLE "supplier_requests" ADD CONSTRAINT "supplier_requests_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_requests" ADD CONSTRAINT "supplier_requests_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_requests" ADD CONSTRAINT "supplier_requests_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_memberships" ADD CONSTRAINT "supplier_memberships_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_memberships" ADD CONSTRAINT "supplier_memberships_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invitations" ADD CONSTRAINT "supplier_invitations_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_invitations" ADD CONSTRAINT "supplier_invitations_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_periods" ADD CONSTRAINT "subscription_periods_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_periods" ADD CONSTRAINT "subscription_periods_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscription_reminders" ADD CONSTRAINT "subscription_reminders_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "subscription_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_credentials" ADD CONSTRAINT "source_credentials_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sync_requests" ADD CONSTRAINT "sync_requests_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written constraints (Prisma cannot express them).
-- ---------------------------------------------------------------------------

-- Existing accounts: everyone who registered (or completed the profile) has a
-- dental specialty and is therefore a PROFESSIONAL. Google accounts that never
-- completed their profile (specialty IS NULL) keep a NULL account type: they
-- have not chosen yet and will pick PROFESSIONAL or SUPPLIER when they finish.
UPDATE "users" SET "accountType" = 'PROFESSIONAL' WHERE "specialty" IS NOT NULL;

-- A specialty only exists on PROFESSIONAL accounts (SUPPLIER accounts never
-- carry one, and neither does an account that has not chosen a type yet).
ALTER TABLE "users"
  ADD CONSTRAINT "users_specialty_requires_professional"
  CHECK ("specialty" IS NULL OR "accountType" = 'PROFESSIONAL');

-- The account type is immutable once set (HU-007: "Tipo de cuenta inmutable").
CREATE FUNCTION "users_account_type_immutable"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'account type is immutable' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "users_account_type_immutable"
  BEFORE UPDATE OF "accountType" ON "users"
  FOR EACH ROW
  WHEN (OLD."accountType" IS NOT NULL AND NEW."accountType" IS DISTINCT FROM OLD."accountType")
  EXECUTE FUNCTION "users_account_type_immutable"();

-- Only SUPPLIER accounts can be supplier members.
CREATE FUNCTION "supplier_memberships_supplier_accounts_only"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "users" WHERE "id" = NEW."userId" AND "accountType" = 'SUPPLIER'
  ) THEN
    RAISE EXCEPTION 'only SUPPLIER accounts can join a supplier' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "supplier_memberships_supplier_accounts_only"
  BEFORE INSERT ON "supplier_memberships"
  FOR EACH ROW EXECUTE FUNCTION "supplier_memberships_supplier_accounts_only"();

-- One open (PENDING) request per account (HU-038).
CREATE UNIQUE INDEX "supplier_requests_one_pending_per_requester"
  ON "supplier_requests"("requesterId") WHERE "status" = 'PENDING';

-- One not-yet-enqueued reconciliation request per source.
CREATE UNIQUE INDEX "sync_requests_one_open_per_source"
  ON "sync_requests"("sourceId") WHERE "enqueuedAt" IS NULL;

-- Subscription periods (HU-040): a period ends after it starts and the periods
-- of one supplier never overlap. Ranges are half-open, so a renewal that starts
-- exactly when the previous period ends is valid.
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "subscription_periods"
  ADD CONSTRAINT "subscription_periods_ends_after_start"
  CHECK ("endsAt" > "startsAt");

ALTER TABLE "subscription_periods"
  ADD CONSTRAINT "subscription_periods_no_overlap"
  EXCLUDE USING gist ("supplierId" WITH =, tsrange("startsAt", "endsAt", '[)') WITH &&);
