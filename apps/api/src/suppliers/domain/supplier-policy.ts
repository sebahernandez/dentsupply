import type { SupplierRole } from '@dentsupply/db';

/**
 * Supplier authorization rules (HU-041), free of I/O so they can be unit
 * tested. The role of a member is evaluated on EVERY request (never cached in
 * the session), so a role change or a removal applies from the next call.
 */

export const SUPPLIER_PERMISSIONS = [
  /** Open the panel overview (everything except the subscription status needs a subscription in force). */
  'panel.view',
  /** The subscription state and its end date. */
  'subscription.status',
  /** The history of subscription periods, with payment references. */
  'subscription.history',
  'members.view',
  'members.manage',
  'invitations.manage',
  'integrations.view',
  'integrations.connect',
  'integrations.disconnect',
  'integrations.sync',
  /** The supplier's own catalog and its sync errors (HU-053), read only. */
  'catalog.view',
  /** Aggregated analytics (HU-055), read only. */
  'analytics.view',
  /** The audit of the supplier's own members, integrations and subscription (HU-059). */
  'audit.view',
] as const;

export type SupplierPermission = (typeof SUPPLIER_PERMISSIONS)[number];

/**
 * The permission matrix. OWNER manages members and integrations and sees the
 * subscription; MANAGER connects, disconnects and syncs integrations; VIEWER
 * only reads the panel.
 */
export const ROLE_PERMISSIONS: Readonly<
  Record<SupplierRole, ReadonlySet<SupplierPermission>>
> = {
  OWNER: new Set(SUPPLIER_PERMISSIONS),
  MANAGER: new Set<SupplierPermission>([
    'panel.view',
    'subscription.status',
    'integrations.view',
    'integrations.connect',
    'integrations.disconnect',
    'integrations.sync',
    'catalog.view',
    'analytics.view',
  ]),
  VIEWER: new Set<SupplierPermission>([
    'panel.view',
    'subscription.status',
    'integrations.view',
    'catalog.view',
    'analytics.view',
  ]),
};

export function can(
  role: SupplierRole,
  permission: SupplierPermission,
): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

/**
 * True when changing a member's role (`nextRole`) or removing them
 * (`nextRole === null`) would leave the supplier without any OWNER.
 * `ownerCount` is the number of OWNERs before the change.
 */
export function wouldLeaveNoOwner(input: {
  ownerCount: number;
  currentRole: SupplierRole;
  nextRole: SupplierRole | null;
}): boolean {
  const losesOwner =
    input.currentRole === 'OWNER' && input.nextRole !== 'OWNER';
  return losesOwner && input.ownerCount - 1 < 1;
}

export type SupplierInvitationView =
  'PENDING' | 'REJECTED' | 'REVOKED' | 'EXPIRED' | 'ACCEPTED';

/** An unanswered invitation past its expiry is reported as EXPIRED. */
export function supplierInvitationView(
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'REVOKED',
  expiresAt: Date,
  now: Date,
): SupplierInvitationView {
  if (status === 'PENDING' && expiresAt.getTime() <= now.getTime()) {
    return 'EXPIRED';
  }
  return status;
}
