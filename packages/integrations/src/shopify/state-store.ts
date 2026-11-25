import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@dentsupply/db';
import { OAUTH_STATE_TTL_MS } from './constants.js';

/** What is remembered about an issued `state` (never the value itself). */
export interface StateRecord {
  id: string;
  supplierId: string;
  shop: string;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface NewStateRecord {
  stateHash: string;
  supplierId: string;
  /** See `bindingOf`: the user and session that started the flow. */
  bindingHash: string;
  shop: string;
  expiresAt: Date;
}

/** Persistence of the states (Prisma in production, in memory in unit tests). */
export interface StateRepository {
  insert(record: NewStateRecord): Promise<void>;
  find(stateHash: string): Promise<StateRecord | null>;
  /**
   * Atomically marks the state as used if, and only if, it is still unused,
   * unexpired and bound to this user and session. True when it did.
   */
  consume(
    id: string,
    binding: { bindingHash: string; now: Date },
  ): Promise<boolean>;
  /** Deletes the states that expired before `before`. */
  purgeExpired(before: Date): Promise<void>;
}

export const hashState = (state: string): string =>
  createHash('sha256').update(state).digest('hex');

/**
 * What ties a state to the person who started the flow: a hash of their user
 * and session ids. Stored instead of the ids, so the state table never holds
 * a user next to a supplier.
 */
export const bindingOf = (userId: string, sessionId: string): string =>
  createHash('sha256')
    .update(`shopify-oauth-binding|${userId}|${sessionId}`)
    .digest('hex');

export type ConsumeResult = { ok: true; state: StateRecord } | { ok: false };

/**
 * The OAuth `state` of a Shopify authorization (HU-031): 256 random bits,
 * stored only as a SHA-256 hash, valid for ten minutes, usable once, and bound
 * to the supplier, the user AND the session that started the flow (through a
 * hash of both). Anyone
 * else presenting it (another user, another session of the same user, a
 * replay, a late callback) gets nothing, and the owner's state survives an
 * attempt by someone else.
 */
export class ShopifyStateStore {
  constructor(
    private readonly repository: StateRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async issue(binding: {
    supplierId: string;
    userId: string;
    sessionId: string;
    shop: string;
  }): Promise<{ state: string; expiresAt: Date }> {
    const now = this.now();
    const state = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + OAUTH_STATE_TTL_MS);
    await this.repository.insert({
      stateHash: hashState(state),
      supplierId: binding.supplierId,
      shop: binding.shop,
      bindingHash: bindingOf(binding.userId, binding.sessionId),
      expiresAt,
    });
    // Old rows are of no use to anyone: keep the table small.
    await this.repository.purgeExpired(
      new Date(now.getTime() - 24 * 3_600_000),
    );
    return { state, expiresAt };
  }

  async consume(
    value: unknown,
    caller: { userId: string; sessionId: string },
  ): Promise<ConsumeResult> {
    if (typeof value !== 'string' || value === '' || value.length > 200) {
      return { ok: false };
    }
    const record = await this.repository.find(hashState(value));
    if (!record) return { ok: false };
    const consumed = await this.repository.consume(record.id, {
      bindingHash: bindingOf(caller.userId, caller.sessionId),
      now: this.now(),
    });
    return consumed ? { ok: true, state: record } : { ok: false };
  }
}

export class PrismaStateRepository implements StateRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async insert(record: NewStateRecord): Promise<void> {
    await this.prisma.shopifyOAuthState.create({ data: record });
  }

  async find(stateHash: string): Promise<StateRecord | null> {
    return this.prisma.shopifyOAuthState.findUnique({
      where: { stateHash },
      select: {
        id: true,
        supplierId: true,
        shop: true,
        expiresAt: true,
        consumedAt: true,
      },
    });
  }

  async consume(
    id: string,
    binding: { bindingHash: string; now: Date },
  ): Promise<boolean> {
    const result = await this.prisma.shopifyOAuthState.updateMany({
      where: {
        id,
        consumedAt: null,
        expiresAt: { gt: binding.now },
        bindingHash: binding.bindingHash,
      },
      data: { consumedAt: binding.now },
    });
    return result.count === 1;
  }

  async purgeExpired(before: Date): Promise<void> {
    await this.prisma.shopifyOAuthState.deleteMany({
      where: { expiresAt: { lt: before } },
    });
  }
}
