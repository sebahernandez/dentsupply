import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@dentsupply/db';

type Tx = Prisma.TransactionClient;

/**
 * Locks the caller's run row (FOR UPDATE does not fire the immutability
 * trigger). Someone else's run, or one of another list, is simply not found.
 */
export async function lockOwnedRun(
  tx: Tx,
  ownerId: string,
  listId: string,
  runId: string,
): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "comparison_runs"
      WHERE "id" = ${runId}::uuid AND "listId" = ${listId}::uuid
        AND "ownerId" = ${ownerId}::uuid
      FOR UPDATE`;
  if (!rows[0]) throw new NotFoundException();
}
