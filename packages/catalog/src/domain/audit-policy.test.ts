import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  findSensitiveMetadata,
  isPlatformAuditAction,
  isStaffAction,
  isSupplierAuditAction,
  sanitizeAuditMetadata,
} from './audit-policy.js';

const ROOT = join(import.meta.dirname, '../../../..');

const SKIP_DIRS = new Set(['node_modules', 'dist', 'generated', '.turbo']);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return SKIP_DIRS.has(name) ? [] : sourceFiles(path);
    }
    return name.endsWith('.ts') && !/\.(test|spec)\.ts$/.test(name)
      ? [path]
      : [];
  });
}

/**
 * Events that are stored (security) but never read back through the API:
 * they concern professionals' accounts, clinics, comparisons and mail.
 */
const INTERNAL_ONLY_PREFIXES = [
  'auth.',
  'clinic.',
  'comparison.',
  'identity.',
  'mail.',
  'profile.',
  'session.',
];

describe('política de auditoría (HU-059)', () => {
  it('los eventos de profesionales nunca son legibles por la plataforma ni por proveedores', () => {
    for (const action of [
      'auth.login',
      'profile.update',
      'session.revoke',
      'clinic.create',
      'comparison.approval.approved',
      'list.create',
      'search.history.clear',
      'rfq.draft.update',
    ]) {
      expect(isPlatformAuditAction(action), action).toBe(false);
      expect(isSupplierAuditAction(action), action).toBe(false);
    }
  });

  it('el proveedor lee miembros, invitaciones, integraciones, fuentes y suscripción', () => {
    for (const action of [
      'supplier.member.remove',
      'supplier.invitation.accept',
      'supplier.integration.sync',
      'source.revoked',
      'subscription.expired',
    ]) {
      expect(isSupplierAuditAction(action), action).toBe(true);
    }
    expect(isSupplierAuditAction('supplier_request.approve')).toBe(false);
  });

  it('las acciones del staff sobre un proveedor se muestran como staff genérico', () => {
    expect(isStaffAction('source.paused')).toBe(true);
    expect(isStaffAction('subscription.period_registered')).toBe(true);
    expect(isStaffAction('supplier.member.remove')).toBe(false);
  });

  it('todo tipo de evento del código está clasificado: legible o interno', () => {
    const files = ['apps/api/src', 'apps/worker/src', 'packages'].flatMap(
      (dir) => sourceFiles(join(ROOT, dir)),
    );
    const found = new Set<string>();
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(
        /action:\s*(?:[^'`\n]*\?\s*)?'([a-z_]+(?:\.[a-z_]+)+)'(?:\s*:\s*'([a-z_]+(?:\.[a-z_]+)+)')?/g,
      )) {
        found.add(m[1]!);
        if (m[2]) found.add(m[2]);
      }
    }
    expect(found.size).toBeGreaterThan(40);
    const unclassified = [...found].filter(
      (action) =>
        !isPlatformAuditAction(action) &&
        !INTERNAL_ONLY_PREFIXES.some((prefix) => action.startsWith(prefix)),
    );
    expect(
      unclassified,
      'Classify the new audit event in audit-policy.ts or INTERNAL_ONLY_PREFIXES',
    ).toEqual([]);
  });
});

describe('metadatos de auditoría', () => {
  const sensitive = {
    token: 'x',
    clientSecret: 'x',
    password: 'x',
    apiKey: 'x',
    credentials: 'x',
    Authorization: 'x',
    cookie: 'x',
    rawContent: 'x',
    body: 'x',
    nested: { accessToken: 'x' },
  };

  it('detecta claves sensibles a cualquier profundidad', () => {
    expect(findSensitiveMetadata(sensitive)).toEqual(
      expect.arrayContaining([
        'token',
        'clientSecret',
        'password',
        'apiKey',
        'credentials',
        'Authorization',
        'cookie',
        'rawContent',
        'body',
        'nested.accessToken',
      ]),
    );
  });

  it('detecta textos largos que parecen contenido original', () => {
    expect(findSensitiveMetadata({ note: 'x'.repeat(501) })).toEqual(['note']);
  });

  it('metadatos normales están limpios', () => {
    expect(
      findSensitiveMetadata({
        supplierId: 'a',
        reason: 'Mantenimiento',
        count: 3,
        via: 'platform',
      }),
    ).toEqual([]);
  });

  it('sanitize descarta lo sensible y acota los textos', () => {
    const clean = sanitizeAuditMetadata({
      ...sensitive,
      reason: 'ok',
      long: 'y'.repeat(900),
    });
    expect(findSensitiveMetadata(clean)).toEqual([]);
    expect(clean.reason).toBe('ok');
    expect((clean.long as string).length).toBe(500);
  });
});
