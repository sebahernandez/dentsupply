import { describe, expect, it } from 'vitest';
import {
  ROLE_PERMISSIONS,
  SUPPLIER_PERMISSIONS,
  can,
  supplierInvitationView,
  wouldLeaveNoOwner,
} from './supplier-policy.js';

describe('matriz de permisos del proveedor', () => {
  it('el OWNER tiene todos los permisos', () => {
    for (const permission of SUPPLIER_PERMISSIONS) {
      expect(can('OWNER', permission)).toBe(true);
    }
  });

  it('el MANAGER conecta, desconecta y sincroniza, pero no gestiona miembros ni ve la suscripción', () => {
    expect(can('MANAGER', 'integrations.connect')).toBe(true);
    expect(can('MANAGER', 'integrations.disconnect')).toBe(true);
    expect(can('MANAGER', 'integrations.sync')).toBe(true);
    expect(can('MANAGER', 'members.view')).toBe(false);
    expect(can('MANAGER', 'members.manage')).toBe(false);
    expect(can('MANAGER', 'invitations.manage')).toBe(false);
    expect(can('MANAGER', 'subscription.history')).toBe(false);
  });

  it('el VIEWER solo consulta', () => {
    expect([...ROLE_PERMISSIONS.VIEWER].sort()).toEqual([
      'analytics.view',
      'catalog.view',
      'integrations.view',
      'panel.view',
      'subscription.status',
    ]);
  });

  it('el catálogo propio y la analítica los leen los tres roles; la auditoría solo el OWNER', () => {
    for (const role of ['OWNER', 'MANAGER', 'VIEWER'] as const) {
      expect(can(role, 'catalog.view')).toBe(true);
      expect(can(role, 'analytics.view')).toBe(true);
    }
    expect(can('OWNER', 'audit.view')).toBe(true);
    expect(can('MANAGER', 'audit.view')).toBe(false);
    expect(can('VIEWER', 'audit.view')).toBe(false);
  });

  it('solo el OWNER y el MANAGER gestionan integraciones: el VIEWER nunca', () => {
    for (const permission of [
      'integrations.connect',
      'integrations.disconnect',
      'integrations.sync',
    ] as const) {
      expect(can('OWNER', permission)).toBe(true);
      expect(can('MANAGER', permission)).toBe(true);
      expect(can('VIEWER', permission)).toBe(false);
    }
  });

  it('ningún permiso permite crear, modificar ni renovar períodos de suscripción', () => {
    expect(
      SUPPLIER_PERMISSIONS.filter((permission) =>
        /period|renew|subscription\.(manage|create|update)/.test(permission),
      ),
    ).toEqual([]);
  });
});

describe('wouldLeaveNoOwner', () => {
  it('protege al único OWNER al quitarlo o cambiarle el rol', () => {
    expect(
      wouldLeaveNoOwner({
        ownerCount: 1,
        currentRole: 'OWNER',
        nextRole: null,
      }),
    ).toBe(true);
    expect(
      wouldLeaveNoOwner({
        ownerCount: 1,
        currentRole: 'OWNER',
        nextRole: 'MANAGER',
      }),
    ).toBe(true);
  });
  it('permite si queda otro OWNER, si sigue siendo OWNER o si no era OWNER', () => {
    expect(
      wouldLeaveNoOwner({
        ownerCount: 2,
        currentRole: 'OWNER',
        nextRole: null,
      }),
    ).toBe(false);
    expect(
      wouldLeaveNoOwner({
        ownerCount: 1,
        currentRole: 'OWNER',
        nextRole: 'OWNER',
      }),
    ).toBe(false);
    expect(
      wouldLeaveNoOwner({
        ownerCount: 1,
        currentRole: 'VIEWER',
        nextRole: null,
      }),
    ).toBe(false);
  });
});

describe('supplierInvitationView', () => {
  const now = new Date('2026-01-10T00:00:00Z');
  it('una invitación pendiente vencida se informa como EXPIRED', () => {
    expect(
      supplierInvitationView('PENDING', new Date('2026-01-09T00:00:00Z'), now),
    ).toBe('EXPIRED');
    expect(
      supplierInvitationView('PENDING', new Date('2026-01-11T00:00:00Z'), now),
    ).toBe('PENDING');
    expect(
      supplierInvitationView('REVOKED', new Date('2026-01-09T00:00:00Z'), now),
    ).toBe('REVOKED');
  });
});
