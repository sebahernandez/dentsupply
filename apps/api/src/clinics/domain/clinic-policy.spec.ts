import { describe, expect, it } from 'vitest';
import {
  canManageClinic,
  invitationView,
  wouldLeaveNoAdmin,
} from './clinic-policy.js';

describe('clinic role policy', () => {
  it('only ADMIN manages the clinic', () => {
    expect(canManageClinic('ADMIN')).toBe(true);
    expect(canManageClinic('MEMBER')).toBe(false);
  });

  it('never allows the last ADMIN to be demoted or removed', () => {
    expect(
      wouldLeaveNoAdmin({
        adminCount: 1,
        currentRole: 'ADMIN',
        nextRole: 'MEMBER',
      }),
    ).toBe(true);
    expect(
      wouldLeaveNoAdmin({
        adminCount: 1,
        currentRole: 'ADMIN',
        nextRole: null,
      }),
    ).toBe(true);
  });

  it('allows changes while another ADMIN remains', () => {
    expect(
      wouldLeaveNoAdmin({
        adminCount: 2,
        currentRole: 'ADMIN',
        nextRole: 'MEMBER',
      }),
    ).toBe(false);
    expect(
      wouldLeaveNoAdmin({
        adminCount: 2,
        currentRole: 'ADMIN',
        nextRole: null,
      }),
    ).toBe(false);
  });

  it('is unaffected by changes that keep or do not touch the ADMIN role', () => {
    expect(
      wouldLeaveNoAdmin({
        adminCount: 1,
        currentRole: 'ADMIN',
        nextRole: 'ADMIN',
      }),
    ).toBe(false);
    expect(
      wouldLeaveNoAdmin({
        adminCount: 1,
        currentRole: 'MEMBER',
        nextRole: null,
      }),
    ).toBe(false);
    expect(
      wouldLeaveNoAdmin({
        adminCount: 1,
        currentRole: 'MEMBER',
        nextRole: 'ADMIN',
      }),
    ).toBe(false);
  });
});

describe('invitation view', () => {
  const now = new Date('2026-11-23T12:00:00Z');
  it('reports a lapsed pending invitation as EXPIRED', () => {
    expect(invitationView('PENDING', new Date(now.getTime() - 1), now)).toBe(
      'EXPIRED',
    );
    expect(invitationView('PENDING', now, now)).toBe('EXPIRED');
    expect(invitationView('PENDING', new Date(now.getTime() + 1), now)).toBe(
      'PENDING',
    );
  });
  it('keeps closed statuses as they are', () => {
    expect(invitationView('REJECTED', new Date(0), now)).toBe('REJECTED');
    expect(invitationView('REVOKED', new Date(0), now)).toBe('REVOKED');
  });
});
