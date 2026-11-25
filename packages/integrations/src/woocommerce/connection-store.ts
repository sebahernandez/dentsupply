import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@dentsupply/db';
import { CONNECTION_TOKEN_TTL_MS } from './constants.js';

/** What is remembered about an issued connection token (never the value). */
export interface ConnectionRecord {
  id: string;
  supplierId: string;
  userHash: string;
  sessionHash: string;
  storeOrigin: string;
  expiresAt: Date;
  usedAt: Date | null;
  outcome: string | null;
  sourceId: string | null;
}

export interface NewConnectionRecord {
  tokenHash: string;
  supplierId: string;
  userHash: string;
  sessionHash: string;
  storeOrigin: string;
  expiresAt: Date;
}

/** Persistence of the connections (Prisma in production, memory in tests). */
export interface ConnectionRepository {
  insert(record: NewConnectionRecord): Promise<void>;
  find(tokenHash: string): Promise<ConnectionRecord | null>;
  /**
   * Atomically marks the token as used if, and only if, it is still unused
   * and unexpired. True for exactly one of any number of concurrent callers.
   */
  claim(id: string, now: Date): Promise<boolean>;
  /** Records how the connection ended (a code, never a message). */
  finish(
    id: string,
    result: { outcome: string; sourceId?: string | null },
  ): Promise<void>;
  /** Deletes the rows that expired before `before`. */
  purgeExpired(before: Date): Promise<void>;
}

export const hashConnectionToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

/** What ties the flow to the user that started it (never the id itself). */
export const userBindingOf = (userId: string): string =>
  createHash('sha256')
    .update(`woocommerce-connection-user|${userId}`)
    .digest('hex');

/** What ties the flow to the browser session that started it. */
export const sessionBindingOf = (userId: string, sessionId: string): string =>
  createHash('sha256')
    .update(`woocommerce-connection-binding|${userId}|${sessionId}`)
    .digest('hex');

/** The only shape a token can have: 256 random bits as 64 hex characters. */
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

export type TokenCheck =
  | { ok: true; record: ConnectionRecord }
  | { ok: false; code: 'UNKNOWN_TOKEN' | 'TOKEN_USED' | 'TOKEN_EXPIRED' };

/**
 * The single-use connection token of a WooCommerce authorization (HU-032).
 * It is the `user_id` of `/wc-auth/v1/authorize`, so it travels in a URL and
 * in the callback body: 256 random bits (hex, so WordPress sanitizing keeps
 * it intact), stored only as a SHA-256 hash, valid for 15 minutes, usable
 * once, and bound to the supplier, the user, the session and the store origin
 * registered when the flow started. It never is a real user id.
 */
export class WooCommerceConnectionStore {
  constructor(
    private readonly repository: ConnectionRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async issue(binding: {
    supplierId: string;
    userId: string;
    sessionId: string;
    storeOrigin: string;
  }): Promise<{ token: string; expiresAt: Date }> {
    const now = this.now();
    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(now.getTime() + CONNECTION_TOKEN_TTL_MS);
    await this.repository.insert({
      tokenHash: hashConnectionToken(token),
      supplierId: binding.supplierId,
      userHash: userBindingOf(binding.userId),
      sessionHash: sessionBindingOf(binding.userId, binding.sessionId),
      storeOrigin: binding.storeOrigin,
      expiresAt,
    });
    // Old rows are of no use to anyone: keep the table small.
    await this.repository.purgeExpired(
      new Date(now.getTime() - 24 * 3_600_000),
    );
    return { token, expiresAt };
  }

  /** Looks the token up and checks it is unused and unexpired (read only). */
  async check(value: unknown): Promise<TokenCheck> {
    if (typeof value !== 'string' || !TOKEN_PATTERN.test(value)) {
      return { ok: false, code: 'UNKNOWN_TOKEN' };
    }
    const record = await this.repository.find(hashConnectionToken(value));
    if (!record) return { ok: false, code: 'UNKNOWN_TOKEN' };
    if (record.usedAt) return { ok: false, code: 'TOKEN_USED' };
    if (record.expiresAt.getTime() <= this.now().getTime()) {
      return { ok: false, code: 'TOKEN_EXPIRED' };
    }
    return { ok: true, record };
  }

  /** Burns the token. True for exactly one caller, whatever the concurrency. */
  claim(record: ConnectionRecord): Promise<boolean> {
    return this.repository.claim(record.id, this.now());
  }

  finish(
    record: ConnectionRecord,
    outcome: string,
    sourceId?: string,
  ): Promise<void> {
    return this.repository.finish(record.id, {
      outcome,
      ...(sourceId ? { sourceId } : {}),
    });
  }

  /**
   * The connection of a returning browser: only the user and the session that
   * started it get it (anyone else, or a forged token, gets null).
   */
  async forBrowser(
    value: unknown,
    caller: { userId: string; sessionId: string },
  ): Promise<ConnectionRecord | null> {
    if (typeof value !== 'string' || !TOKEN_PATTERN.test(value)) return null;
    const record = await this.repository.find(hashConnectionToken(value));
    if (!record) return null;
    return record.userHash === userBindingOf(caller.userId) &&
      record.sessionHash === sessionBindingOf(caller.userId, caller.sessionId)
      ? record
      : null;
  }
}

export class PrismaConnectionRepository implements ConnectionRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async insert(record: NewConnectionRecord): Promise<void> {
    await this.prisma.wooCommerceConnection.create({ data: record });
  }

  async find(tokenHash: string): Promise<ConnectionRecord | null> {
    return this.prisma.wooCommerceConnection.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        supplierId: true,
        userHash: true,
        sessionHash: true,
        storeOrigin: true,
        expiresAt: true,
        usedAt: true,
        outcome: true,
        sourceId: true,
      },
    });
  }

  async claim(id: string, now: Date): Promise<boolean> {
    const result = await this.prisma.wooCommerceConnection.updateMany({
      where: { id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    return result.count === 1;
  }

  async finish(
    id: string,
    result: { outcome: string; sourceId?: string | null },
  ): Promise<void> {
    await this.prisma.wooCommerceConnection.update({
      where: { id },
      data: { outcome: result.outcome, sourceId: result.sourceId ?? null },
    });
  }

  async purgeExpired(before: Date): Promise<void> {
    await this.prisma.wooCommerceConnection.deleteMany({
      where: { expiresAt: { lt: before } },
    });
  }
}
