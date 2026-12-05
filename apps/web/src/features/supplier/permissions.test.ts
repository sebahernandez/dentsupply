import { describe, expect, it } from 'vitest';
import { panelLinks } from './panel-nav';
import { abilitiesOf, isSubscriptionActive } from './permissions';

describe('abilitiesOf (HU-041)', () => {
  it('OWNER manages members, invitations and integrations and sees the periods', () => {
    expect(abilitiesOf('OWNER')).toEqual({
      manageMembers: true,
      manageInvitations: true,
      connectIntegrations: true,
      reconnectIntegrations: true,
      syncIntegrations: true,
      disconnectIntegrations: true,
      seeSubscriptionHistory: true,
      seeAudit: true,
    });
  });
  it('MANAGER handles integrations but not members', () => {
    expect(abilitiesOf('MANAGER')).toEqual({
      manageMembers: false,
      manageInvitations: false,
      connectIntegrations: true,
      reconnectIntegrations: true,
      syncIntegrations: true,
      disconnectIntegrations: true,
      seeSubscriptionHistory: false,
      seeAudit: false,
    });
  });
  it('VIEWER only reads', () => {
    expect(Object.values(abilitiesOf('VIEWER')).every((v) => !v)).toBe(true);
  });
  it('the sections follow the role', () => {
    const labels = (role: 'OWNER' | 'MANAGER' | 'VIEWER') =>
      panelLinks(role).map((link) => link.label);
    expect(labels('OWNER')).toEqual([
      'Resumen',
      'Catálogo',
      'Integraciones',
      'Analítica',
      'Miembros',
      'Invitaciones',
      'Auditoría',
      'Suscripción',
    ]);
    expect(labels('MANAGER')).toEqual([
      'Resumen',
      'Catálogo',
      'Integraciones',
      'Analítica',
      'Suscripción',
    ]);
    expect(labels('VIEWER')).toEqual(labels('MANAGER'));
  });
  it('only an ACTIVE subscription opens the panel', () => {
    const at = (state: 'ACTIVE' | 'UPCOMING' | 'EXPIRED' | 'NONE') =>
      isSubscriptionActive({ state, validUntil: null, startsAt: null });
    expect(at('ACTIVE')).toBe(true);
    expect(at('UPCOMING') || at('EXPIRED') || at('NONE')).toBe(false);
  });
});
