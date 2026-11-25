import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@dentsupply/db';
import { SyncError } from '@dentsupply/catalog';
import type {
  CredentialAad,
  CredentialCipher,
} from '../crypto/credential-cipher.js';
import { WOOCOMMERCE_KEYS_PURPOSE } from './constants.js';

type Db = PrismaClient | Prisma.TransactionClient;

/** What is stored (encrypted) for a connected store. Never leaves the server. */
export interface StoredWooCommerceKeys {
  /** The registered origin: the only place these keys are ever sent to. */
  origin: string;
  consumerKey: string;
  consumerSecret: string;
  /** Id of the key in the store (to find it when revoking). */
  keyId: number | null;
  permissions: 'read';
}

export interface WooCommerceCredentialDeps {
  prisma: PrismaClient;
  cipher: CredentialCipher;
}

/**
 * The REST API keys of a WooCommerce store, encrypted with AES-256-GCM (AAD:
 * row, source, purpose) in the same table as every private integration's
 * credentials. The plaintext only exists inside a request to the store.
 */
export class WooCommerceCredentialService {
  constructor(private readonly deps: WooCommerceCredentialDeps) {}

  /**
   * Replaces the stored keys of a source atomically (delete + create). Pass
   * the caller's transaction to make it part of a larger change.
   */
  async saveKeys(
    sourceId: string,
    keys: StoredWooCommerceKeys,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    if (!tx) {
      await this.deps.prisma.$transaction((inner) =>
        this.saveKeys(sourceId, keys, inner),
      );
      return;
    }
    const id = randomUUID();
    const ciphertext = this.deps.cipher.encrypt(
      JSON.stringify(keys),
      this.aad(id, sourceId),
    );
    await tx.sourceCredential.deleteMany({ where: { sourceId } });
    await tx.sourceCredential.create({ data: { id, sourceId, ciphertext } });
  }

  async loadKeys(
    sourceId: string,
    db: Db = this.deps.prisma,
  ): Promise<StoredWooCommerceKeys | null> {
    const row = await db.sourceCredential.findUnique({ where: { sourceId } });
    if (!row) return null;
    return JSON.parse(
      this.deps.cipher.decrypt(row.ciphertext, this.aad(row.id, sourceId)),
    ) as StoredWooCommerceKeys;
  }

  /**
   * The keys to call the store with. A source without credentials is a
   * permanent AUTH_REJECTED (the executor revokes the source); so are keys
   * stored for a different origin than the source's domain.
   */
  async keysFor(source: {
    id: string;
    domain: string | null;
  }): Promise<StoredWooCommerceKeys> {
    const keys = await this.loadKeys(source.id);
    if (!keys) {
      throw new SyncError('CREDENTIALS_MISSING', 'PERMANENT', {
        reason: 'AUTH_REJECTED',
      });
    }
    if (source.domain === null || keys.origin !== `https://${source.domain}`) {
      // Never send keys anywhere but the store they were issued for.
      throw new SyncError('ORIGIN_MISMATCH', 'PERMANENT', { reason: 'OTHER' });
    }
    return keys;
  }

  private aad(credentialId: string, sourceId: string): CredentialAad {
    return { credentialId, sourceId, purpose: WOOCOMMERCE_KEYS_PURPOSE };
  }
}
