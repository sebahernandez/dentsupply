import { Prisma, type PrismaClient } from '@dentsupply/db';

const LOCK_TIMEOUT_MS = 2 * 60 * 60 * 1000;

/**
 * Runs `fn` while holding a transaction-scoped PostgreSQL advisory lock named
 * `name`. Concurrent callers with the same name wait for each other. The lock
 * lives on a dedicated connection; if the process dies the connection closes
 * and PostgreSQL releases it, so there is never a stale lock.
 */
export function withAdvisoryLock<T>(
  prisma: PrismaClient,
  name: string,
  fn: () => Promise<T>,
): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${name}, 0))`,
      );
      return fn();
    },
    { timeout: LOCK_TIMEOUT_MS, maxWait: 60_000 },
  );
}

/** Locks one publication row for the rest of the transaction. */
export async function lockPublicationRow(
  tx: Prisma.TransactionClient,
  publicationId: string,
): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT "id" FROM "publications" WHERE "id" = ${publicationId}::uuid FOR UPDATE`,
  );
  return rows.length > 0;
}
