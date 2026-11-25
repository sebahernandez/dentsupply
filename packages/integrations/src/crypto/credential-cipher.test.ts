import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CredentialCipher,
  CredentialCryptoError,
  parseKey,
  type CredentialAad,
} from './credential-cipher.js';

const aad: CredentialAad = {
  credentialId: '11111111-1111-4111-8111-111111111111',
  sourceId: '22222222-2222-4222-8222-222222222222',
  purpose: 'shopify-token',
};
const newKey = () => randomBytes(32);
const cipherWith = (key = newKey(), id = 'k1') =>
  new CredentialCipher({ keys: { [id]: key }, currentKeyId: id });

const codeOf = (fn: () => unknown): string | undefined => {
  try {
    fn();
  } catch (error) {
    return (error as CredentialCryptoError).code;
  }
  return undefined;
};

describe('CredentialCipher', () => {
  it('descifra lo que cifró y nunca deja el texto plano en el resultado', () => {
    const cipher = cipherWith();
    const secret = 'shpat_super-secreto-123';
    const stored = cipher.encrypt(secret, aad);
    expect(stored).not.toContain(secret);
    expect(stored.startsWith('k1.')).toBe(true);
    expect(cipher.decrypt(stored, aad)).toBe(secret);
  });

  it('usa un IV aleatorio distinto de 12 bytes en cada cifrado', () => {
    const cipher = cipherWith();
    const a = cipher.encrypt('igual', aad);
    const b = cipher.encrypt('igual', aad);
    expect(a).not.toBe(b);
    const iv = Buffer.from(a.split('.')[1] as string, 'base64url');
    expect(iv.length).toBe(12);
  });

  it('detecta un texto cifrado manipulado (cuerpo, etiqueta o IV)', () => {
    const cipher = cipherWith();
    const [id, iv, tag, body] = cipher.encrypt('secreto', aad).split('.') as [
      string,
      string,
      string,
      string,
    ];
    const flip = (text: string) => {
      const bytes = Buffer.from(text, 'base64url');
      bytes[0] = (bytes[0] ?? 0) ^ 0x01;
      return bytes.toString('base64url');
    };
    for (const tampered of [
      [id, iv, tag, flip(body)],
      [id, iv, flip(tag), body],
      [id, flip(iv), tag, body],
    ]) {
      expect(codeOf(() => cipher.decrypt(tampered.join('.'), aad))).toBe(
        'AUTHENTICATION_FAILED',
      );
    }
  });

  it.each([
    ['otro id de credencial', { ...aad, credentialId: 'otra' }],
    ['otra fuente', { ...aad, sourceId: 'otra' }],
    ['otro propósito', { ...aad, purpose: 'shopify-app-secret' }],
  ])('rechaza un AAD distinto: %s', (_name, wrong) => {
    const cipher = cipherWith();
    const stored = cipher.encrypt('secreto', aad);
    expect(codeOf(() => cipher.decrypt(stored, wrong))).toBe(
      'AUTHENTICATION_FAILED',
    );
  });

  it('rechaza una clave equivocada con el mismo id', () => {
    const stored = cipherWith(newKey()).encrypt('secreto', aad);
    expect(codeOf(() => cipherWith(newKey()).decrypt(stored, aad))).toBe(
      'AUTHENTICATION_FAILED',
    );
  });

  it('distingue una clave desconocida y un formato inválido', () => {
    const stored = cipherWith(newKey(), 'k1').encrypt('secreto', aad);
    expect(codeOf(() => cipherWith(newKey(), 'k2').decrypt(stored, aad))).toBe(
      'UNKNOWN_KEY',
    );
    expect(codeOf(() => cipherWith().decrypt('no-es-un-cifrado', aad))).toBe(
      'MALFORMED',
    );
    expect(codeOf(() => cipherWith().decrypt('k1.aa.bb.cc', aad))).toBe(
      'MALFORMED',
    );
  });

  it('permite rotar: descifra con la clave anterior y cifra con la vigente', () => {
    const oldKey = newKey();
    const before = cipherWith(oldKey, 'k1').encrypt('antiguo', aad);
    const rotated = new CredentialCipher({
      keys: { k1: oldKey, k2: newKey() },
      currentKeyId: 'k2',
    });
    expect(rotated.decrypt(before, aad)).toBe('antiguo');
    expect(rotated.encrypt('nuevo', aad).startsWith('k2.')).toBe(true);
  });

  it('los errores nunca incluyen el secreto ni la clave', () => {
    const key = newKey();
    const cipher = cipherWith(key);
    const stored = cipher.encrypt('shpat_secreto', aad);
    try {
      cipher.decrypt(stored, { ...aad, purpose: 'otro' });
    } catch (error) {
      const text = JSON.stringify(error) + String(error);
      expect(text).not.toContain('shpat_secreto');
      expect(text).not.toContain(key.toString('base64'));
      expect(text).not.toContain(stored);
    }
  });
});

describe('parseKey y fromEnv', () => {
  it('exige 32 bytes en base64 y no tiene valor por defecto', () => {
    expect(parseKey(randomBytes(32).toString('base64')).length).toBe(32);
    expect(codeOf(() => parseKey(undefined))).toBe('KEY_MISSING');
    expect(codeOf(() => parseKey('   '))).toBe('KEY_MISSING');
    expect(codeOf(() => parseKey(randomBytes(16).toString('base64')))).toBe(
      'KEY_INVALID',
    );
    expect(codeOf(() => parseKey('esto no es base64!!'))).toBe('KEY_INVALID');
    expect(codeOf(() => CredentialCipher.fromEnv({}))).toBe('KEY_MISSING');
  });

  it('lee la clave y su id del entorno', () => {
    const env = {
      CREDENTIALS_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
      CREDENTIALS_ENCRYPTION_KEY_ID: 'k7',
    };
    expect(
      CredentialCipher.fromEnv(env).encrypt('x', aad).startsWith('k7.'),
    ).toBe(true);
  });
});
