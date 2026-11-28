import { describe, expect, it } from 'vitest';
import {
  EVIDENCE_MAX_AGE_DAYS,
  PUBLIC_RETRY_AFTER_CAP_MS,
  accessBlockNotBefore,
  defaultSyncPolicy,
  evaluateSyncGate,
  evidenceExpiresAt,
  initialSourceStatus,
  isEvidenceExpired,
  isSyncDue,
  publicRequestIntervalMs,
  readSyncPolicy,
  type GateInput,
} from './sync-policy.js';

const DAY = 24 * 3_600_000;
const now = new Date('2026-11-24T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);

describe('Estado inicial de una fuente (HU-030)', () => {
  it.each([
    ['PUBLIC', 'ACTIVE', 'PENDING_VERIFICATION'],
    ['PUBLIC', 'SUSPENDED', 'PENDING_VERIFICATION'],
    ['SHOPIFY', 'ACTIVE', 'ACTIVE'],
    ['WOOCOMMERCE', 'ACTIVE', 'ACTIVE'],
    ['SHOPIFY', 'SUSPENDED', 'SUSPENDED'],
    ['FILE_IMPORT', 'ACTIVE', 'ACTIVE'],
    ['FILE_IMPORT', 'SUSPENDED', 'ACTIVE'],
  ] as const)('%s de un proveedor %s nace %s', (kind, supplier, expected) => {
    expect(initialSourceStatus(kind, supplier)).toBe(expected);
  });
});

describe('Evidencia de permiso (HU-030)', () => {
  const verified = new Date('2026-08-26T12:00:00Z');

  it('la base de términos de uso vence a los 90 días', () => {
    expect(EVIDENCE_MAX_AGE_DAYS).toBe(90);
    const evidence = {
      basis: 'TERMS_AND_ROBOTS' as const,
      verifiedAt: verified,
    };
    expect(evidenceExpiresAt(evidence)).toEqual(
      new Date(verified.getTime() + 90 * DAY),
    );
    expect(
      isEvidenceExpired(evidence, new Date(verified.getTime() + 90 * DAY)),
    ).toBe(false);
    expect(
      isEvidenceExpired(evidence, new Date(verified.getTime() + 90 * DAY + 1)),
    ).toBe(true);
  });

  it('el permiso escrito no vence', () => {
    const evidence = {
      basis: 'WRITTEN_PERMISSION' as const,
      verifiedAt: verified,
    };
    expect(evidenceExpiresAt(evidence)).toBeNull();
    expect(isEvidenceExpired(evidence, new Date('2040-01-01'))).toBe(false);
  });
});

describe('Compuerta de una sincronización (HU-030)', () => {
  const gate = (override: Partial<GateInput>) =>
    evaluateSyncGate({
      kind: 'PUBLIC',
      status: 'ACTIVE',
      evidence: { basis: 'TERMS_AND_ROBOTS', verifiedAt: ago(DAY) },
      lastRunStartedAt: null,
      attempt: 1,
      now,
      ...override,
    });

  it.each([
    ['PENDING_VERIFICATION', 'SOURCE_PENDING_VERIFICATION'],
    ['PAUSED', 'SOURCE_PAUSED'],
    ['SUSPENDED', 'SOURCE_SUSPENDED'],
    ['REVOKED', 'SOURCE_REVOKED'],
  ] as const)('una fuente %s no sincroniza', (status, reason) => {
    expect(gate({ status })).toEqual({ run: false, reason });
    expect(gate({ status, kind: 'SHOPIFY' })).toEqual({ run: false, reason });
  });

  it('una fuente pública activa con evidencia vigente sincroniza', () => {
    expect(gate({})).toEqual({ run: true });
  });

  it('sin evidencia vuelve a PENDING_VERIFICATION', () => {
    expect(gate({ evidence: null })).toMatchObject({
      run: false,
      reason: 'NO_EVIDENCE',
      transitionTo: { status: 'PENDING_VERIFICATION' },
    });
  });

  it('con evidencia de más de 90 días vuelve a PENDING_VERIFICATION', () => {
    expect(
      gate({
        evidence: { basis: 'TERMS_AND_ROBOTS', verifiedAt: ago(91 * DAY) },
      }),
    ).toMatchObject({
      run: false,
      reason: 'EVIDENCE_EXPIRED',
      transitionTo: { status: 'PENDING_VERIFICATION' },
    });
    expect(
      gate({
        evidence: { basis: 'TERMS_AND_ROBOTS', verifiedAt: ago(89 * DAY) },
      }),
    ).toEqual({ run: true });
  });

  it('una pública sincroniza como máximo cada 24 horas, pero un reintento no cuenta como otra ejecución', () => {
    expect(gate({ lastRunStartedAt: ago(DAY - 1000) })).toEqual({
      run: false,
      reason: 'MIN_INTERVAL',
    });
    expect(gate({ lastRunStartedAt: ago(DAY) })).toEqual({ run: true });
    expect(gate({ lastRunStartedAt: ago(1000), attempt: 2 })).toEqual({
      run: true,
    });
  });

  it('una integración privada no tiene el límite de 24 horas ni exige evidencia', () => {
    expect(
      gate({ kind: 'SHOPIFY', evidence: null, lastRunStartedAt: ago(1000) }),
    ).toEqual({ run: true });
  });
});

describe('Ritmo y calendario (HU-030)', () => {
  it('1 solicitud por segundo, o el Crawl-delay si es mayor', () => {
    expect(publicRequestIntervalMs(null)).toBe(1000);
    expect(publicRequestIntervalMs(500)).toBe(1000);
    expect(publicRequestIntervalMs(5000)).toBe(5000);
  });

  it('la política de cada tipo', () => {
    expect(defaultSyncPolicy('PUBLIC', ['/p/'])).toEqual({
      mode: 'PUBLIC',
      minIntervalHours: 24,
      requestsPerSecond: 1,
      productPaths: ['/p/'],
    });
    expect(defaultSyncPolicy('FILE_IMPORT')).toEqual({ mode: 'MANUAL' });
  });

  it('una política vieja o vacía se lee como manual', () => {
    expect(readSyncPolicy({})).toEqual({ mode: 'MANUAL' });
    expect(readSyncPolicy(null)).toEqual({ mode: 'MANUAL' });
  });

  it.each([
    ['PRIVATE', null, true],
    ['PRIVATE', 23.9 * 3_600_000, false],
    ['PRIVATE', 24 * 3_600_000, true],
    ['PUBLIC', 10 * 3_600_000, false],
    ['PUBLIC', 25 * 3_600_000, true],
    ['MANUAL', null, false],
  ] as const)(
    '%s con última actividad hace %s: toca = %s',
    (mode, agoMs, due) => {
      expect(isSyncDue({ mode }, agoMs === null ? null : ago(agoMs), now)).toBe(
        due,
      );
    },
  );
});

describe('Retry-After de un control de acceso (HU-033)', () => {
  const base: GateInput = {
    kind: 'PUBLIC',
    status: 'ACTIVE',
    evidence: { basis: 'TERMS_AND_ROBOTS', verifiedAt: ago(DAY) },
    lastRunStartedAt: null,
    attempt: 1,
    now,
  };

  it('mientras no pase el Retry-After la compuerta no deja correr, aunque hayan pasado 24 horas', () => {
    expect(
      evaluateSyncGate({
        ...base,
        lastRunStartedAt: ago(2 * DAY),
        notBefore: new Date(now.getTime() + 1000),
      }),
    ).toEqual({ run: false, reason: 'RETRY_AFTER' });
    expect(
      evaluateSyncGate({ ...base, notBefore: new Date(now.getTime() - 1) }),
    ).toEqual({ run: true });
    expect(evaluateSyncGate({ ...base, notBefore: null })).toEqual({
      run: true,
    });
  });

  it('el Retry-After cuenta desde el inicio de la ejecución, se acota a 7 días y sin él no hay espera extra', () => {
    const started = new Date('2026-11-24T10:00:00Z');
    expect(accessBlockNotBefore(started, 120_000)?.toISOString()).toBe(
      '2026-11-24T10:02:00.000Z',
    );
    expect(accessBlockNotBefore(started, 90 * DAY)?.getTime()).toBe(
      started.getTime() + PUBLIC_RETRY_AFTER_CAP_MS,
    );
    expect(accessBlockNotBefore(started, null)).toBeNull();
    expect(accessBlockNotBefore(started, 0)).toBeNull();
  });
});
