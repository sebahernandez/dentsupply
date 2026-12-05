import { describe, expect, it } from 'vitest';
import { integrationHealth } from './integration-health.js';

const now = new Date('2026-12-05T12:00:00.000Z');
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
const base = {
  sourceStatus: 'ACTIVE' as const,
  lastRunStatus: 'COMPLETED' as const,
  lastSuccessAt: hoursAgo(1),
  connectedAt: hoursAgo(500),
  now,
};

describe('integrationHealth (HU-054)', () => {
  it('REQUIERE RECONEXIÓN gana sobre todo lo demás', () => {
    expect(
      integrationHealth({
        ...base,
        sourceStatus: 'REVOKED',
        lastRunStatus: 'FAILED',
      }),
    ).toBe('REQUIRES_RECONNECT');
  });
  it('SUSPENDIDA gana sobre ERROR y ATRASADA', () => {
    expect(
      integrationHealth({
        ...base,
        sourceStatus: 'SUSPENDED',
        lastRunStatus: 'FAILED',
      }),
    ).toBe('SUSPENDED');
  });
  it('ERROR cuando la última corrida falló', () => {
    expect(integrationHealth({ ...base, lastRunStatus: 'FAILED' })).toBe(
      'ERROR',
    );
  });
  it('ATRASADA con una corrida parcial o sin éxito en 72 horas', () => {
    expect(integrationHealth({ ...base, lastRunStatus: 'PARTIAL' })).toBe(
      'DELAYED',
    );
    expect(integrationHealth({ ...base, lastSuccessAt: hoursAgo(73) })).toBe(
      'DELAYED',
    );
    expect(integrationHealth({ ...base, lastSuccessAt: hoursAgo(72) })).toBe(
      'HEALTHY',
    );
  });
  it('una integración recién conectada sin corridas no está atrasada hasta las 72 horas', () => {
    const fresh = { ...base, lastRunStatus: null, lastSuccessAt: null };
    expect(integrationHealth({ ...fresh, connectedAt: hoursAgo(10) })).toBe(
      'HEALTHY',
    );
    expect(integrationHealth({ ...fresh, connectedAt: hoursAgo(100) })).toBe(
      'DELAYED',
    );
  });
  it('SALUDABLE en el caso normal', () => {
    expect(integrationHealth(base)).toBe('HEALTHY');
  });
});
