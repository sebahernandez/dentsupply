import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_ID_PATTERN = /^[a-z0-9]{1,16}$/;
/** Id of the key used when the environment does not name one. */
export const DEFAULT_KEY_ID = 'k1';

export type CredentialCryptoErrorCode =
  | 'KEY_MISSING'
  | 'KEY_INVALID'
  | 'MALFORMED'
  | 'UNKNOWN_KEY'
  | 'AUTHENTICATION_FAILED';

/**
 * Failure of the credential cipher. The message is a fixed code: it never
 * carries the plaintext, the ciphertext or any key material.
 */
export class CredentialCryptoError extends Error {
  constructor(readonly code: CredentialCryptoErrorCode) {
    super(code);
    this.name = 'CredentialCryptoError';
  }
}

/**
 * What a ciphertext is bound to (additional authenticated data): the row that
 * holds it, the owner of that row and what the secret is for. Moving a
 * ciphertext to another row, owner or purpose makes decryption fail, so a
 * database write cannot turn one credential into another.
 */
export interface CredentialAad {
  /** Id of the row that stores the ciphertext (the credential id). */
  credentialId: string;
  /** Id of the owner of the secret (the source id, or the supplier id). */
  sourceId: string;
  /** What the secret is, for example `shopify-token`. */
  purpose: string;
}

function aadBytes(aad: CredentialAad): Buffer {
  return Buffer.from(
    `dentsupply.credential.v1|${aad.purpose}|${aad.sourceId}|${aad.credentialId}`,
    'utf8',
  );
}

const b64 = (data: Buffer): string => data.toString('base64url');
const unb64 = (text: string): Buffer => Buffer.from(text, 'base64url');

/** Decodes a base64 (or base64url) key and checks it is exactly 32 bytes. */
export function parseKey(encoded: string | undefined): Buffer {
  const text = encoded?.trim();
  if (!text) throw new CredentialCryptoError('KEY_MISSING');
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(text)) {
    throw new CredentialCryptoError('KEY_INVALID');
  }
  const key = Buffer.from(text, 'base64');
  if (key.length !== KEY_BYTES) throw new CredentialCryptoError('KEY_INVALID');
  return key;
}

export interface CredentialCipherOptions {
  /** Every key that can decrypt, by id (older ones stay while rotating). */
  keys: Record<string, Buffer>;
  /** The key new ciphertexts use. */
  currentKeyId: string;
}

/**
 * AES-256-GCM for secrets at rest (HU-031). A fresh random 96-bit IV per
 * encryption, the 128-bit authentication tag, and AAD bound to the credential
 * row, its owner and its purpose. The stored text is
 * `<keyId>.<iv>.<tag>.<ciphertext>` (base64url); the key id prefix lets a
 * later rotation decrypt old values with their key while new ones use the
 * current one. The key never lives in the database.
 */
export class CredentialCipher {
  private readonly keys: Map<string, Buffer>;
  private readonly currentKeyId: string;

  constructor(options: CredentialCipherOptions) {
    this.keys = new Map();
    for (const [id, key] of Object.entries(options.keys)) {
      if (!KEY_ID_PATTERN.test(id) || key.length !== KEY_BYTES) {
        throw new CredentialCryptoError('KEY_INVALID');
      }
      this.keys.set(id, key);
    }
    if (!this.keys.has(options.currentKeyId)) {
      throw new CredentialCryptoError('KEY_MISSING');
    }
    this.currentKeyId = options.currentKeyId;
  }

  /**
   * Reads `CREDENTIALS_ENCRYPTION_KEY` (32 bytes, base64) and, optionally,
   * `CREDENTIALS_ENCRYPTION_KEY_ID`. There is no default key: a missing or
   * malformed one throws, so the process never runs with unprotected data.
   */
  static fromEnv(env: NodeJS.ProcessEnv): CredentialCipher {
    const currentKeyId =
      env.CREDENTIALS_ENCRYPTION_KEY_ID?.trim() || DEFAULT_KEY_ID;
    return new CredentialCipher({
      keys: { [currentKeyId]: parseKey(env.CREDENTIALS_ENCRYPTION_KEY) },
      currentKeyId,
    });
  }

  encrypt(plaintext: string, aad: CredentialAad): string {
    const key = this.keys.get(this.currentKeyId) as Buffer;
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, key, iv, {
      authTagLength: TAG_BYTES,
    });
    cipher.setAAD(aadBytes(aad));
    const body = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    return [
      this.currentKeyId,
      b64(iv),
      b64(cipher.getAuthTag()),
      b64(body),
    ].join('.');
  }

  decrypt(payload: string, aad: CredentialAad): string {
    const parts = payload.split('.');
    if (parts.length !== 4) throw new CredentialCryptoError('MALFORMED');
    const [keyId, ivText, tagText, bodyText] = parts as [
      string,
      string,
      string,
      string,
    ];
    const key = this.keys.get(keyId);
    if (!key) throw new CredentialCryptoError('UNKNOWN_KEY');
    const iv = unb64(ivText);
    const tag = unb64(tagText);
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      throw new CredentialCryptoError('MALFORMED');
    }
    try {
      const decipher = createDecipheriv(ALGORITHM, key, iv, {
        authTagLength: TAG_BYTES,
      });
      decipher.setAAD(aadBytes(aad));
      decipher.setAuthTag(tag);
      return Buffer.concat([
        decipher.update(unb64(bodyText)),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      // Wrong key, wrong AAD or a modified ciphertext: indistinguishable.
      throw new CredentialCryptoError('AUTHENTICATION_FAILED');
    }
  }
}
