import { describe, expect, it } from 'vitest';
import type { IntegrationDetail, WeekFigure } from '@/lib/api/types';
import {
  BELOW_THRESHOLD_TEXT,
  INCOMPLETE_TEXT,
  describeFigure,
  figureValue,
} from './analytics-format';
import { describeActor, describeAction } from './audit-format';
import { describePrice, describeStock } from './catalog-format';
import {
  HEALTH_LABELS,
  canReconnect,
  canSyncNow,
  describeSyncOutcome,
  describeSyncRateLimit,
  healthTone,
} from './integration-health';

const integration = (
  over: Partial<IntegrationDetail> = {},
): IntegrationDetail => ({
  id: 'i1',
  platform: 'SHOPIFY',
  name: 'Tienda',
  shopDomain: 'tienda.myshopify.com',
  status: 'ACTIVE',
  health: 'HEALTHY',
  grantedScopes: ['read_products'],
  lastSuccessfulSyncAt: null,
  lastAttemptAt: null,
  nextScheduledSyncAt: null,
  lastWebhookAt: null,
  credentialsSavedAt: null,
  ...over,
});

describe('integration health (HU-054)', () => {
  it('names every health in plain Spanish', () => {
    expect(HEALTH_LABELS).toEqual({
      REQUIRES_RECONNECT: 'Requiere reconexión',
      SUSPENDED: 'Suspendida',
      ERROR: 'Con error',
      DELAYED: 'Atrasada',
      HEALTHY: 'Saludable',
    });
  });
  it('marks only a healthy integration as calm; failures are destructive', () => {
    expect(healthTone('HEALTHY')).toBe('secondary');
    expect(healthTone('REQUIRES_RECONNECT')).toBe('destructive');
    expect(healthTone('ERROR')).toBe('destructive');
    expect(healthTone('DELAYED')).toBe('outline');
    expect(healthTone('SUSPENDED')).toBe('outline');
  });
  it('offers reconnect only when revoked and sync only when active', () => {
    expect(canReconnect(integration({ status: 'REVOKED' }))).toBe(true);
    expect(canReconnect(integration())).toBe(false);
    expect(canSyncNow(integration())).toBe(true);
    expect(canSyncNow(integration({ status: 'REVOKED' }))).toBe(false);
    expect(canSyncNow(integration({ status: 'SUSPENDED' }))).toBe(false);
  });
  it('explains each sync outcome and when a rejected sync may be asked again', () => {
    const at = (iso: string) => `<${iso}>`;
    expect(describeSyncOutcome({ outcome: 'QUEUED', at: 'x' }, at)).toContain(
      'Pedimos la sincronización',
    );
    expect(
      describeSyncOutcome(
        { outcome: 'ALREADY_RUNNING', runId: 'r', at: 'T' },
        at,
      ),
    ).toContain('en curso desde el <T>');
    expect(describeSyncRateLimit('2026-12-05T15:00:00.000Z', at)).toContain(
      'Podrás volver a pedirla desde el <2026-12-05T15:00:00.000Z>',
    );
    expect(describeSyncRateLimit(null, at)).toContain('más tarde');
  });
});

describe('analytics figures (HU-055)', () => {
  const ok: WeekFigure = {
    weekStart: '2026-11-23',
    status: 'OK',
    appearances: 12,
  };
  it('shows a number only above the privacy threshold', () => {
    expect(describeFigure(ok)).toBe('12');
    expect(figureValue(ok)).toBe(12);
  });
  it('never shows a number below the threshold or when counting failed', () => {
    const below: WeekFigure = {
      weekStart: '2026-11-16',
      status: 'BELOW_THRESHOLD',
    };
    const incomplete: WeekFigure = {
      weekStart: '2026-11-09',
      status: 'INCOMPLETE',
    };
    expect(describeFigure(below)).toBe(BELOW_THRESHOLD_TEXT);
    expect(describeFigure(below)).toBe('menos de 5');
    expect(describeFigure(incomplete)).toBe(INCOMPLETE_TEXT);
    expect(describeFigure(incomplete)).toBe('datos incompletos');
    expect(figureValue(below)).toBeNull();
    expect(figureValue(incomplete)).toBeNull();
  });
});

describe('catalog data that the source did not give (HU-053)', () => {
  it('never invents a price or a stock', () => {
    expect(
      describePrice({ price: null, currency: null, taxStatus: 'UNKNOWN' }),
    ).toBe('Precio por consultar');
    expect(
      describeStock({ state: 'UNKNOWN', quantity: null, reported: null }),
    ).toBe('Stock desconocido');
  });
  it('shows the declared price with currency and tax, and the exact stock quantity', () => {
    expect(
      describePrice({ price: '12990', currency: 'CLP', taxStatus: 'INCLUDED' }),
    ).toMatch(/12\.990.*IVA incluido/);
    expect(
      describePrice({ price: '10', currency: 'XXZ', taxStatus: 'UNKNOWN' }),
    ).toContain('IVA no informado');
    expect(
      describeStock({
        state: 'IN_STOCK',
        quantity: '42.000000',
        reported: null,
      }),
    ).toBe('Con stock · 42 u.');
  });
});

describe('audit wording (HU-059)', () => {
  it('shows staff as one generic label and members by name', () => {
    expect(describeActor({ kind: 'STAFF', label: 'Staff de DentSupply' })).toBe(
      'Staff de DentSupply',
    );
    expect(describeActor({ kind: 'MEMBER', name: 'Olga' })).toBe('Olga');
    expect(describeActor({ kind: 'SYSTEM' })).toBe('Sistema');
    expect(describeActor(null)).toBe('Sistema');
    expect(describeActor({ id: 'u', name: 'Ana Admin' })).toBe('Ana Admin');
  });
  it('keeps an unknown action visible as its code', () => {
    expect(describeAction('source.paused')).toBe('Fuente pausada');
    expect(describeAction('something.new')).toBe('something.new');
  });
});
