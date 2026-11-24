import type { SupplierRole } from '@dentsupply/db';
import type { IdentityRequest } from '../../identity/http/identity-context.js';

/** The caller's membership in the supplier named by `:supplierId`. */
export interface SupplierMembershipContext {
  membershipId: string;
  supplierId: string;
  userId: string;
  role: SupplierRole;
}

export type SupplierRequest = IdentityRequest & {
  supplierMembership?: SupplierMembershipContext;
};

export const SUPPLIER_ACCESS_KEY = 'SUPPLIER_ACCESS';
