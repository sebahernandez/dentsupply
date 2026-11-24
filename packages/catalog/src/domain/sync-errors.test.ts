import { describe, expect, it } from 'vitest';
import {
  BACKOFF_CAP_MS,
  MAX_SYNC_ATTEMPTS,
  RETRY_AFTER_CAP_MS,
  SyncError,
  backoffDelayMs,
  classifyError,
  classifyHttpStatus,
  permanentFailureTransition,
  shouldRetry,
  type ClassifiedFailure,
} from './sync-errors.js';

const withCode = (code: string, name = 'Error') =>
  Object.assign(new Error('x'), { code, name });

describe('Taxonomía de errores de sincronización (HU-036)', () => {
  it('hasta 5 intentos en total', () => {
    expect(MAX_SYNC_ATTEMPTS).toBe(5);
  });

  describe('estados HTTP', () => {
    it.each([200, 204, 301, 304])('%i no es un error', (status) => {
      expect(classifyHttpStatus(status)).toBeNull();
    });

    it.each([408, 429, 500, 502, 503, 504, 599])(
      '%i es transitorio',
      (status) => {
        expect(classifyHttpStatus(status)).toMatchObject({
          code: `HTTP_${status}`,
          kind: 'TRANSIENT',
          httpStatus: status,
        });
      },
    );

    it.each([401, 403])(
      '%i es permanente: credenciales o permiso retirados',
      (status) => {
        expect(classifyHttpStatus(status)).toMatchObject({
          kind: 'PERMANENT',
          reason: 'AUTH_REJECTED',
        });
      },
    );

    it.each([404, 410])(
      '%i es permanente: la tienda ya no existe',
      (status) => {
        expect(classifyHttpStatus(status)).toMatchObject({
          kind: 'PERMANENT',
          reason: 'STORE_GONE',
        });
      },
    );

    it.each([400, 405, 409, 422])(
      '%i es permanente pero no dice nada de la fuente',
      (status) => {
        expect(classifyHttpStatus(status)).toMatchObject({
          kind: 'PERMANENT',
          reason: 'OTHER',
        });
      },
    );

    it('conserva el Retry-After de un 429', () => {
      expect(classifyHttpStatus(429, 90_000)).toMatchObject({
        retryAfterMs: 90_000,
      });
    });
  });

  describe('errores lanzados', () => {
    it('un SyncError se respeta tal cual', () => {
      const error = new SyncError('PERMISSION_WITHDRAWN', 'PERMANENT', {
        reason: 'PERMISSION_WITHDRAWN',
      });
      expect(classifyError(error)).toMatchObject({
        code: 'PERMISSION_WITHDRAWN',
        kind: 'PERMANENT',
        reason: 'PERMISSION_WITHDRAWN',
      });
    });

    it.each([
      'ECONNRESET',
      'ECONNREFUSED',
      'ETIMEDOUT',
      'ENOTFOUND',
      'EAI_AGAIN',
      'EPIPE',
      'UND_ERR_CONNECT_TIMEOUT',
      'UND_ERR_HEADERS_TIMEOUT',
      'UND_ERR_SOCKET',
    ])('el código de red %s es transitorio', (code) => {
      expect(classifyError(withCode(code))).toMatchObject({
        code: `NETWORK_${code}`,
        kind: 'TRANSIENT',
      });
    });

    it.each(['AbortError', 'TimeoutError'])(
      '%s es un timeout transitorio',
      (name) => {
        expect(classifyError(withCode('X', name))).toMatchObject({
          code: 'TIMEOUT',
          kind: 'TRANSIENT',
        });
      },
    );

    it('un error del cliente de salida transitorio se reintenta; uno de política no', () => {
      const transient = Object.assign(new Error('x'), {
        name: 'EgressError',
        code: 'TIMEOUT',
        transient: true,
      });
      const policy = Object.assign(new Error('x'), {
        name: 'EgressError',
        code: 'BLOCKED_ADDRESS',
        transient: false,
      });
      expect(classifyError(transient)).toMatchObject({
        code: 'EGRESS_TIMEOUT',
        kind: 'TRANSIENT',
      });
      expect(classifyError(policy)).toMatchObject({
        code: 'EGRESS_BLOCKED_ADDRESS',
        kind: 'PERMANENT',
        reason: 'OTHER',
      });
    });

    it('robots.txt inaccesible es transitorio', () => {
      expect(
        classifyError(
          Object.assign(new Error('x'), { name: 'RobotsUnavailableError' }),
        ),
      ).toMatchObject({ code: 'ROBOTS_UNAVAILABLE', kind: 'TRANSIENT' });
    });

    it.each(['P1001', 'P1002', 'P1008', 'P1017'])(
      'la base de datos inaccesible (%s) es transitoria',
      (code) => {
        expect(classifyError(withCode(code))).toMatchObject({
          code: 'DATABASE_UNAVAILABLE',
          kind: 'TRANSIENT',
        });
      },
    );

    it('un error desconocido no se reintenta a ciegas y solo guarda su clase', () => {
      const failure = classifyError(new TypeError('contenido secreto'));
      expect(failure).toMatchObject({ code: 'TypeError', kind: 'UNKNOWN' });
      expect(JSON.stringify(failure)).not.toContain('secreto');
      expect(classifyError('texto')).toMatchObject({ kind: 'UNKNOWN' });
    });
  });

  describe('reintentos', () => {
    const transient: ClassifiedFailure = {
      code: 'HTTP_503',
      kind: 'TRANSIENT',
      reason: null,
      retryAfterMs: null,
      httpStatus: 503,
    };

    it.each([
      [1, true],
      [4, true],
      [5, false],
      [6, false],
    ])('tras el intento %i se reintenta = %s', (attempt, retry) => {
      expect(shouldRetry(transient, attempt)).toBe(retry);
    });

    it.each(['PERMANENT', 'UNKNOWN'] as const)(
      'un error %s nunca se reintenta',
      (kind) => {
        expect(shouldRetry({ ...transient, kind }, 1)).toBe(false);
      },
    );

    it('la espera crece de forma exponencial dentro de su variación aleatoria', () => {
      const none = { retryAfterMs: null };
      const steps = [30_000, 60_000, 120_000, 240_000, 480_000];
      steps.forEach((step, i) => {
        const low = backoffDelayMs(i + 1, none, () => 0);
        const high = backoffDelayMs(i + 1, none, () => 1);
        expect(low).toBe(step / 2);
        expect(high).toBe(step);
      });
    });

    it('la espera tiene un tope', () => {
      expect(backoffDelayMs(30, { retryAfterMs: null }, () => 1)).toBe(
        BACKOFF_CAP_MS,
      );
    });

    it('Retry-After es un piso: nunca se espera menos', () => {
      for (const random of [0, 0.3, 1]) {
        expect(
          backoffDelayMs(1, { retryAfterMs: 120_000 }, () => random),
        ).toBeGreaterThanOrEqual(120_000);
      }
      expect(backoffDelayMs(1, { retryAfterMs: 120_000 }, () => 0)).toBe(
        120_000,
      );
    });

    it('un Retry-After desmedido se acota', () => {
      expect(
        backoffDelayMs(1, { retryAfterMs: 90 * 24 * 3_600_000 }, () => 0),
      ).toBe(RETRY_AFTER_CAP_MS);
    });

    it('la variación aleatoria realmente varía', () => {
      const values = new Set(
        Array.from({ length: 20 }, (_, i) =>
          backoffDelayMs(2, { retryAfterMs: null }, () => i / 20),
        ),
      );
      expect(values.size).toBeGreaterThan(10);
    });
  });

  describe('qué cambia en la fuente tras un error permanente', () => {
    const permanent = (
      reason: ClassifiedFailure['reason'],
    ): ClassifiedFailure => ({
      code: 'HTTP_401',
      kind: 'PERMANENT',
      reason,
      retryAfterMs: null,
      httpStatus: 401,
    });

    it.each(['SHOPIFY', 'WOOCOMMERCE'] as const)(
      'una integración %s con credenciales rechazadas o tienda inexistente queda REVOKED',
      (kind) => {
        for (const reason of ['AUTH_REJECTED', 'STORE_GONE'] as const) {
          expect(
            permanentFailureTransition(kind, true, permanent(reason)),
          ).toEqual({ to: 'REVOKED', reason });
        }
      },
    );

    it('una fuente pública con permiso retirado queda PAUSED', () => {
      for (const reason of [
        'AUTH_REJECTED',
        'STORE_GONE',
        'PERMISSION_WITHDRAWN',
      ] as const) {
        expect(
          permanentFailureTransition('PUBLIC', false, permanent(reason)),
        ).toEqual({ to: 'PAUSED', reason });
      }
    });

    it('un error permanente genérico, uno transitorio o una importación de archivo no cambian nada', () => {
      expect(
        permanentFailureTransition('SHOPIFY', true, permanent('OTHER')),
      ).toBeNull();
      expect(
        permanentFailureTransition(
          'FILE_IMPORT',
          false,
          permanent('AUTH_REJECTED'),
        ),
      ).toBeNull();
      expect(
        permanentFailureTransition('SHOPIFY', true, {
          ...permanent('AUTH_REJECTED'),
          kind: 'TRANSIENT',
        }),
      ).toBeNull();
    });
  });
});
