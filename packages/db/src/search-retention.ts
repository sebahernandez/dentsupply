import type { PrismaClient } from './generated/client.js';

/** Hashed IPs are kept for 30 days (HU-001) and then deleted. */
export const IP_HASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export interface SearchCleanupResult {
  /** Anonymous IP-hash rows older than 30 days. */
  ipHashesDeleted: number;
  /** Pending queries whose 24 hours are over (HU-002). */
  pendingDeleted: number;
}

/**
 * Data-retention sweep for the anonymous search state. `now` is a parameter so
 * tests move time instead of sleeping. Both deletes are idempotent.
 */
export async function cleanupSearchData(
  prisma: PrismaClient,
  now: Date = new Date(),
): Promise<SearchCleanupResult> {
  const cutoff = new Date(now.getTime() - IP_HASH_RETENTION_MS);
  const [ipHashes, pending] = await prisma.$transaction([
    prisma.anonymousIpSearch.deleteMany({
      where: { createdAt: { lt: cutoff } },
    }),
    prisma.pendingSearch.deleteMany({ where: { expiresAt: { lte: now } } }),
  ]);
  return { ipHashesDeleted: ipHashes.count, pendingDeleted: pending.count };
}
