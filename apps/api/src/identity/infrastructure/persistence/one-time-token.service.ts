import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  OneTimeToken,
  OneTimeTokenPurpose,
  Prisma,
  PrismaClient,
} from '@dentsupply/db';
import { PRISMA } from '../../../database.module.js';

export type TokenTx = Prisma.TransactionClient;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Single-use expiring tokens (email verification, email change). Only the
 * SHA-256 hash is stored; the raw token exists in the email link alone.
 */
@Injectable()
export class OneTimeTokenService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /**
   * Issues a new token and invalidates every other unconsumed token of the
   * same user and purpose, so only the most recent link works.
   */
  async issue(input: {
    userId: string;
    purpose: OneTimeTokenPurpose;
    ttlMs: number;
    newEmail?: string;
  }): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.prisma.$transaction([
      this.prisma.oneTimeToken.deleteMany({
        where: {
          userId: input.userId,
          purpose: input.purpose,
          consumedAt: null,
        },
      }),
      this.prisma.oneTimeToken.create({
        data: {
          userId: input.userId,
          purpose: input.purpose,
          tokenHash: hashToken(token),
          newEmail: input.newEmail ?? null,
          expiresAt: new Date(Date.now() + input.ttlMs),
        },
      }),
    ]);
    return token;
  }

  /**
   * Atomically consumes a valid token and runs `work` in the same transaction.
   * Returns null when the token is unknown, expired, already used or issued
   * for another purpose. If `work` throws, the token is not consumed.
   */
  async consume<T>(
    token: string,
    purpose: OneTimeTokenPurpose,
    work: (tx: TokenTx, row: OneTimeToken) => Promise<T>,
  ): Promise<T | null> {
    const tokenHash = hashToken(token);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.oneTimeToken.findUnique({ where: { tokenHash } });
      if (!row || row.purpose !== purpose) return null;
      const now = new Date();
      // The conditional update is the single-use guard: of two concurrent
      // consumers only one sees count === 1.
      const claimed = await tx.oneTimeToken.updateMany({
        where: { id: row.id, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      if (claimed.count !== 1) return null;
      return work(tx, row);
    });
  }
}
