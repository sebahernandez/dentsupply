import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@dentsupply/db';
import type { PrismaCatalogStore } from '@dentsupply/catalog';
import { SyncError } from '@dentsupply/catalog';
import type { EgressClient } from '@dentsupply/egress';
import type {
  CredentialAad,
  CredentialCipher,
} from '../crypto/credential-cipher.js';
import {
  SHOPIFY_APP_SECRET_PURPOSE,
  SHOPIFY_TOKEN_PURPOSE,
  TOKEN_REFRESH_MARGIN_MS,
} from './constants.js';
import {
  refreshAccessToken,
  type ShopifyAppCredentials,
  type ShopifyTokenResponse,
} from './oauth.js';

type Db = PrismaClient | Prisma.TransactionClient;

/** What is stored (encrypted) for a connected shop. Never leaves the server. */
export interface StoredShopifyToken {
  shop: string;
  accessToken: string;
  refreshToken: string | null;
  /** ISO instant; null for a non-expiring token. */
  expiresAt: string | null;
  refreshExpiresAt: string | null;
  scopes: string[];
}

export interface ShopifyCredentialDeps {
  prisma: PrismaClient;
  store: Pick<PrismaCatalogStore, 'withLock'>;
  cipher: CredentialCipher;
  egress: EgressClient;
  now?: () => Date;
}

export function tokenFromResponse(
  shop: string,
  response: ShopifyTokenResponse,
  now: Date,
): StoredShopifyToken {
  const at = (seconds: number | null) =>
    seconds === null
      ? null
      : new Date(now.getTime() + seconds * 1000).toISOString();
  return {
    shop,
    accessToken: response.accessToken,
    refreshToken: response.refreshToken,
    expiresAt: at(response.expiresIn),
    refreshExpiresAt: at(response.refreshTokenExpiresIn),
    scopes: response.scopes,
  };
}

/**
 * Credentials of the Shopify integration: the supplier's custom-app client
 * secret and the shop's offline access token, both encrypted with
 * AES-256-GCM (AAD: row, owner, purpose). The expiring token is refreshed
 * before it lapses, one refresh at a time per source.
 */
export class ShopifyCredentialService {
  private readonly now: () => Date;

  constructor(private readonly deps: ShopifyCredentialDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  // ---- the supplier's custom app ---------------------------------------

  async saveApp(
    supplierId: string,
    clientId: string,
    clientSecret: string,
    db: Db = this.deps.prisma,
  ): Promise<{ id: string; updated: boolean }> {
    const existing = await db.shopifyApp.findUnique({
      where: { supplierId },
      select: { id: true },
    });
    const id = existing?.id ?? randomUUID();
    const ciphertext = this.deps.cipher.encrypt(
      clientSecret,
      this.appAad(id, supplierId),
    );
    await db.shopifyApp.upsert({
      where: { supplierId },
      create: { id, supplierId, clientId, clientSecretCiphertext: ciphertext },
      update: { clientId, clientSecretCiphertext: ciphertext },
    });
    return { id, updated: existing !== null };
  }

  /** The app with its decrypted secret (server side only), or null. */
  async getApp(
    supplierId: string,
    db: Db = this.deps.prisma,
  ): Promise<(ShopifyAppCredentials & { id: string }) | null> {
    const row = await db.shopifyApp.findUnique({ where: { supplierId } });
    if (!row) return null;
    return {
      id: row.id,
      clientId: row.clientId,
      clientSecret: this.deps.cipher.decrypt(
        row.clientSecretCiphertext,
        this.appAad(row.id, supplierId),
      ),
    };
  }

  // ---- the shop's token --------------------------------------------------

  /**
   * Replaces the stored token of a source atomically (delete + create). Pass
   * the caller's transaction to make it part of a larger change.
   */
  async saveToken(
    sourceId: string,
    token: StoredShopifyToken,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    if (!tx) {
      await this.deps.prisma.$transaction((inner) =>
        this.saveToken(sourceId, token, inner),
      );
      return;
    }
    const id = randomUUID();
    const ciphertext = this.deps.cipher.encrypt(
      JSON.stringify(token),
      this.tokenAad(id, sourceId),
    );
    await tx.sourceCredential.deleteMany({ where: { sourceId } });
    await tx.sourceCredential.create({ data: { id, sourceId, ciphertext } });
  }

  async loadToken(
    sourceId: string,
    db: Db = this.deps.prisma,
  ): Promise<StoredShopifyToken | null> {
    const row = await db.sourceCredential.findUnique({ where: { sourceId } });
    if (!row) return null;
    return JSON.parse(
      this.deps.cipher.decrypt(row.ciphertext, this.tokenAad(row.id, sourceId)),
    ) as StoredShopifyToken;
  }

  /**
   * The scopes granted to the stored token (HU-054). The token is decrypted
   * here and only the scope names leave this method.
   */
  async grantedScopes(sourceId: string): Promise<string[] | null> {
    const token = await this.loadToken(sourceId);
    return token ? [...token.scopes] : null;
  }

  /**
   * The access token to call the API with, refreshed first when it expires
   * soon. A source without credentials, or whose refresh token was rejected,
   * is a permanent AUTH_REJECTED (the executor revokes the source).
   */
  async accessTokenFor(source: {
    id: string;
    supplierId: string;
  }): Promise<{ shop: string; accessToken: string }> {
    const first = await this.loadToken(source.id);
    if (!first) {
      throw new SyncError('CREDENTIALS_MISSING', 'PERMANENT', {
        reason: 'AUTH_REJECTED',
      });
    }
    if (!this.needsRefresh(first)) {
      return { shop: first.shop, accessToken: first.accessToken };
    }
    return this.deps.store.withLock(`shopify.token:${source.id}`, async () => {
      // Another process may have refreshed while this one waited.
      const current = (await this.loadToken(source.id)) ?? first;
      if (!this.needsRefresh(current)) {
        return { shop: current.shop, accessToken: current.accessToken };
      }
      // A refresh token past its 90 days can never be used again (HU-056):
      // the integration ends up "requires reconnect" without asking Shopify.
      if (
        !current.refreshToken ||
        (current.refreshExpiresAt !== null &&
          new Date(current.refreshExpiresAt).getTime() <= this.now().getTime())
      ) {
        throw new SyncError('TOKEN_EXPIRED', 'PERMANENT', {
          reason: 'AUTH_REJECTED',
        });
      }
      const app = await this.getApp(source.supplierId);
      if (!app) {
        throw new SyncError('APP_MISSING', 'PERMANENT', {
          reason: 'AUTH_REJECTED',
        });
      }
      const refreshed = await refreshAccessToken(
        this.deps.egress,
        current.shop,
        app,
        current.refreshToken,
      );
      const next = tokenFromResponse(current.shop, refreshed, this.now());
      await this.saveToken(source.id, next);
      return { shop: next.shop, accessToken: next.accessToken };
    });
  }

  private needsRefresh(token: StoredShopifyToken): boolean {
    if (!token.expiresAt) return false;
    return (
      new Date(token.expiresAt).getTime() - TOKEN_REFRESH_MARGIN_MS <=
      this.now().getTime()
    );
  }

  private appAad(appId: string, supplierId: string): CredentialAad {
    return {
      credentialId: appId,
      sourceId: supplierId,
      purpose: SHOPIFY_APP_SECRET_PURPOSE,
    };
  }

  private tokenAad(credentialId: string, sourceId: string): CredentialAad {
    return { credentialId, sourceId, purpose: SHOPIFY_TOKEN_PURPOSE };
  }
}
