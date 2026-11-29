import type { Prisma, PrismaClient } from '@dentsupply/db';

type Tx = Prisma.TransactionClient;

/**
 * Puts a list in the processing queue (HU-017): UPLOADED, with a fresh
 * request recorded in the outbox in the same transaction. The request id is
 * the list's active request: it is what makes the job idempotent and what
 * rejects a duplicate or stale delivery.
 */
export async function queueListForProcessing(
  tx: Tx,
  listId: string,
  now: Date,
): Promise<string> {
  const request = await tx.listProcessingRequest.create({ data: { listId } });
  await tx.productList.update({
    where: { id: listId },
    data: {
      status: 'UPLOADED',
      activeRequestId: request.id,
      processingToken: null,
      processingStartedAt: null,
      attempts: 0,
      progressDone: null,
      progressTotal: null,
      progressUnit: null,
      failureCode: null,
      failureReference: null,
      updatedAt: now,
    },
  });
  return request.id;
}

export interface PendingProcessingRequest {
  id: string;
  listId: string;
}

/**
 * Database outbox behind the `ingestion.process-list` queue. The API has no
 * queue client: it records the request and the worker drains it into BullMQ
 * with the request id as job id, so a repeated delivery never queues a list
 * twice.
 */
export class ListProcessingOutbox {
  constructor(private readonly prisma: PrismaClient) {}

  async drain(
    enqueue: (request: PendingProcessingRequest) => Promise<void>,
    now: Date = new Date(),
  ): Promise<number> {
    const waiting = await this.prisma.listProcessingRequest.findMany({
      where: { enqueuedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    let handed = 0;
    for (const request of waiting) {
      await enqueue({ id: request.id, listId: request.listId });
      await this.prisma.listProcessingRequest.updateMany({
        where: { id: request.id, enqueuedAt: null },
        data: { enqueuedAt: now },
      });
      handed += 1;
    }
    // Requests that were handed over long ago are no longer needed.
    await this.prisma.listProcessingRequest.deleteMany({
      where: { enqueuedAt: { lt: new Date(now.getTime() - 24 * 3_600_000) } },
    });
    return handed;
  }
}
