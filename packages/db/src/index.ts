import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.js';

export { PrismaClient };
export {
  Prisma,
  AccountType,
  BaseUnit,
  BrandMatch,
  ClinicInvitationStatus,
  ClinicRole,
  ComparisonApprovalLevel,
  ComparisonStrategy,
  ContactChannelKind,
  IdentifierKind,
  LinkOrigin,
  ItemSearchStatus,
  ListFileFormat,
  ListItemSource,
  MatchLevel,
  MatchOutcome,
  MatchReviewReason,
  NeedsReviewReason,
  OneTimeTokenPurpose,
  PlatformRole,
  PriceBasis,
  ProductListStatus,
  PublicationStatus,
  SourceKind,
  SourceStatus,
  Specialty,
  StockState,
  SupplierInvitationStatus,
  SupplierKind,
  SupplierPlatform,
  SupplierRequestStatus,
  SupplierRole,
  SupplierStatus,
  SyncRunStatus,
  TaxStatus,
  VersionSearchStatus,
} from './generated/client.js';
export type {
  Clinic,
  ClinicInvitation,
  ClinicMembership,
  OneTimeToken,
} from './generated/client.js';

export {
  IP_HASH_RETENTION_MS,
  cleanupSearchData,
  type SearchCleanupResult,
} from './search-retention.js';

/**
 * Creates a PrismaClient backed by the PostgreSQL driver adapter.
 * The connection string defaults to the DATABASE_URL environment variable.
 */
export function createPrismaClient(
  connectionString: string | undefined = process.env.DATABASE_URL,
): PrismaClient {
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}
