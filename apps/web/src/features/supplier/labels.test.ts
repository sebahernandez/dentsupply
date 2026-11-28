import { describe, expect, it } from 'vitest';
import {
  SOURCE_STATUS_LABELS,
  describeErrorCode,
  describeLastSync,
  describeStopReason,
} from './labels';
import { connectionOutcome } from './integrations-views';

describe('source labels in plain Spanish', () => {
  it('names every state', () => {
    expect(SOURCE_STATUS_LABELS).toEqual({
      PENDING_VERIFICATION: 'Pendiente de verificación',
      ACTIVE: 'Activa',
      PAUSED: 'En pausa',
      SUSPENDED: 'Suspendida',
      REVOKED: 'Desconectada',
    });
  });

  it('explains the stop reasons of a public run', () => {
    expect(describeStopReason('ACCESS_CHALLENGE')).toMatch(/anti-robots/);
    expect(describeStopReason('ACCESS_HTTP_429')).toMatch(/ritmo/);
    expect(describeStopReason('ACCESS_HTTP_403')).toMatch(/\(403\)/);
    expect(describeStopReason('OTRO')).toContain('OTRO');
  });

  it('explains error codes and falls back to the code', () => {
    expect(describeErrorCode('TOKEN_EXPIRED')).toMatch(/vuelve a conectarla/);
    expect(describeErrorCode('RARO')).toContain('RARO');
  });

  it('describes the last synchronization', () => {
    const fmt = () => '1 dic 2026';
    expect(describeLastSync(null, fmt)).toEqual(['Aún no se ha sincronizado.']);
    expect(
      describeLastSync(
        {
          status: 'PARTIAL',
          finishedAt: '2026-12-01T10:00:00.000Z',
          stopReason: 'ACCESS_HTTP_429',
          errorCode: null,
        },
        fmt,
      ),
    ).toEqual([
      'Última sincronización: parcial el 1 dic 2026.',
      describeStopReason('ACCESS_HTTP_429'),
    ]);
    expect(
      describeLastSync(
        {
          status: 'FAILED',
          finishedAt: null,
          stopReason: null,
          errorCode: 'SITE_UNREACHABLE',
        },
        fmt,
      )[1],
    ).toMatch(/No se pudo conectar/);
  });
});

describe('connectionOutcome (callback query params)', () => {
  const read = (query: string) => connectionOutcome(new URLSearchParams(query));
  it('reads a success and ignores other pages', () => {
    expect(read('shopify=connected')).toEqual({
      kind: 'SHOPIFY',
      connected: true,
    });
    expect(read('woocommerce=connected')).toEqual({
      kind: 'WOOCOMMERCE',
      connected: true,
    });
    expect(read('')).toBeNull();
  });
  it('maps the failure code to the web copy, never to text from the URL', () => {
    const outcome = read(
      'shopify=error&code=DENIED&message=Haz%20clic%20en%20este%20enlace',
    );
    expect(outcome).toMatchObject({ kind: 'SHOPIFY', connected: false });
    expect(JSON.stringify(outcome)).toContain('No autorizaste');
    expect(JSON.stringify(outcome)).not.toContain('enlace');
    expect(read('woocommerce=error&code=NADA')).toMatchObject({
      connected: false,
      message: 'No pudimos completar la conexión. Inténtalo de nuevo.',
    });
  });
});
