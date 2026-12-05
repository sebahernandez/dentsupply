import type { SubscriptionSummary, SupplierRole } from '@/lib/api/types';

/**
 * What the panel offers to each role (HU-041, HU-052). A UX hint only: the API
 * checks the role of the caller on every request and rejects anything outside
 * it with a 403.
 */
export interface PanelAbilities {
  /** Members list and role changes (OWNER). */
  manageMembers: boolean;
  /** Invitations (OWNER). */
  manageInvitations: boolean;
  /** Connect an integration or start a store authorization. */
  connectIntegrations: boolean;
  /** Reconnect a revoked integration (OWNER, MANAGER). */
  reconnectIntegrations: boolean;
  /** "Sync now" on an integration (OWNER, MANAGER). */
  syncIntegrations: boolean;
  /** Delete the credentials of an integration. */
  disconnectIntegrations: boolean;
  /** Periods with their payment references (OWNER). */
  seeSubscriptionHistory: boolean;
  /** The audit of the supplier, last 90 days (OWNER, HU-059). */
  seeAudit: boolean;
}

export function abilitiesOf(role: SupplierRole): PanelAbilities {
  const owner = role === 'OWNER';
  const manager = owner || role === 'MANAGER';
  return {
    manageMembers: owner,
    manageInvitations: owner,
    connectIntegrations: manager,
    reconnectIntegrations: manager,
    syncIntegrations: manager,
    disconnectIntegrations: manager,
    seeSubscriptionHistory: owner,
    seeAudit: owner,
  };
}

/** Panel, members and connections need a subscription in force (HU-040). */
export const isSubscriptionActive = (s: SubscriptionSummary): boolean =>
  s.state === 'ACTIVE';
