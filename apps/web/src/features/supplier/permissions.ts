import type { SubscriptionSummary, SupplierRole } from '@/lib/api/types';

/**
 * What the panel offers to each role (HU-041). A UX hint only: the API checks
 * the role of the caller on every request and rejects anything outside it.
 */
export interface PanelAbilities {
  /** Members list and role changes (OWNER). */
  manageMembers: boolean;
  /** Invitations (OWNER). */
  manageInvitations: boolean;
  /** Connect an integration or start a store authorization. */
  connectIntegrations: boolean;
  /** Delete the credentials of an integration. */
  disconnectIntegrations: boolean;
  /** Periods with their payment references (OWNER). */
  seeSubscriptionHistory: boolean;
}

export function abilitiesOf(role: SupplierRole): PanelAbilities {
  const owner = role === 'OWNER';
  const manager = owner || role === 'MANAGER';
  return {
    manageMembers: owner,
    manageInvitations: owner,
    connectIntegrations: manager,
    disconnectIntegrations: manager,
    seeSubscriptionHistory: owner,
  };
}

/** Panel, members and connections need a subscription in force (HU-040). */
export const isSubscriptionActive = (s: SubscriptionSummary): boolean =>
  s.state === 'ACTIVE';
