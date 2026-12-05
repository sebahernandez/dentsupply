import type {
  SourceKind,
  SourceStatus,
  SupplierPlatform,
  SupplierRequestStatus,
  SupplierRole,
} from '@dentsupply/db';
import type {
  IntegrationHealth,
  SubscriptionStatus,
} from '@dentsupply/catalog';
import {
  supplierInvitationView,
  type SupplierInvitationView,
} from '../domain/supplier-policy.js';

/**
 * Response DTOs are explicit allowlists: rows are mapped field by field so a
 * new column can never leak into a response (credentials, internal notes,
 * payment references of other suppliers, ...).
 */

export interface SupplierRequestDto {
  id: string;
  status: SupplierRequestStatus;
  legalName: string;
  rut: string;
  website: string;
  contactName: string;
  contactPhone: string;
  platform: SupplierPlatform;
  message: string | null;
  createdAt: Date;
  decidedAt: Date | null;
  /** Shown to the requester only when the request was rejected. */
  rejectionReason: string | null;
}

export const toSupplierRequestDto = (row: {
  id: string;
  status: SupplierRequestStatus;
  legalName: string;
  rut: string;
  website: string;
  contactName: string;
  contactPhone: string;
  platform: SupplierPlatform;
  message: string | null;
  createdAt: Date;
  decidedAt: Date | null;
  rejectionReason: string | null;
}): SupplierRequestDto => ({
  id: row.id,
  status: row.status,
  legalName: row.legalName,
  rut: row.rut,
  website: row.website,
  contactName: row.contactName,
  contactPhone: row.contactPhone,
  platform: row.platform,
  message: row.message,
  createdAt: row.createdAt,
  decidedAt: row.decidedAt,
  rejectionReason: row.status === 'REJECTED' ? row.rejectionReason : null,
});

/** What the staff sees in the queue: the request plus who sent it. */
export interface StaffSupplierRequestDto extends SupplierRequestDto {
  requester: { id: string; name: string; email: string };
  /** Who decided (HU-057): null while PENDING or when the account was deleted. */
  decidedBy: { id: string; name: string } | null;
  decisionNote: string | null;
  supplierId: string | null;
}

export const toStaffSupplierRequestDto = (
  row: Parameters<typeof toSupplierRequestDto>[0] & {
    requester: { id: string; name: string; email: string };
    decidedBy?: { id: string; name: string } | null;
    decisionNote: string | null;
    supplierId: string | null;
  },
): StaffSupplierRequestDto => ({
  ...toSupplierRequestDto(row),
  rejectionReason: row.rejectionReason,
  requester: {
    id: row.requester.id,
    name: row.requester.name,
    email: row.requester.email,
  },
  decidedBy: row.decidedBy
    ? { id: row.decidedBy.id, name: row.decidedBy.name }
    : null,
  decisionNote: row.decisionNote,
  supplierId: row.supplierId,
});

export interface SubscriptionDto {
  state: SubscriptionStatus['state'];
  /** When the coverage in force ends (exclusive). */
  validUntil: Date | null;
  /** When the next period starts (state UPCOMING). */
  startsAt: Date | null;
}

export const toSubscriptionDto = (
  status: SubscriptionStatus,
): SubscriptionDto => ({
  state: status.state,
  validUntil: status.validUntil,
  startsAt: status.startsAt,
});

export interface PeriodDto {
  id: string;
  startsAt: Date;
  endsAt: Date;
  paymentReference: string;
  createdAt: Date;
}

export const toPeriodDto = (row: {
  id: string;
  startsAt: Date;
  endsAt: Date;
  paymentReference: string;
  createdAt: Date;
}): PeriodDto => ({
  id: row.id,
  startsAt: row.startsAt,
  endsAt: row.endsAt,
  paymentReference: row.paymentReference,
  createdAt: row.createdAt,
});

export interface MemberDto {
  /** Membership id (not the user id). */
  id: string;
  name: string;
  email: string;
  role: SupplierRole;
  joinedAt: Date;
}

export const toMemberDto = (row: {
  id: string;
  role: SupplierRole;
  joinedAt: Date;
  user: { name: string; email: string };
}): MemberDto => ({
  id: row.id,
  name: row.user.name,
  email: row.user.email,
  role: row.role,
  joinedAt: row.joinedAt,
});

export interface InvitationDto {
  id: string;
  email: string;
  role: SupplierRole;
  status: SupplierInvitationView;
  expiresAt: Date;
  createdAt: Date;
}

export const toInvitationDto = (
  row: {
    id: string;
    email: string;
    role: SupplierRole;
    status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'REVOKED';
    expiresAt: Date;
    createdAt: Date;
  },
  now: Date,
): InvitationDto => ({
  id: row.id,
  email: row.email,
  role: row.role,
  status: supplierInvitationView(row.status, row.expiresAt, now),
  expiresAt: row.expiresAt,
  createdAt: row.createdAt,
});

/** The last finished run of a source, as the supplier may see it. */
export interface LastSyncDto {
  status: 'COMPLETED' | 'FAILED' | 'PARTIAL';
  finishedAt: Date | null;
  /** Access control that stopped a public run on purpose (HU-033). */
  stopReason: string | null;
  /** Error code of a failed run (a code, never a message or a secret). */
  errorCode: string | null;
}

export interface SourceDto {
  id: string;
  name: string;
  kind: SourceKind;
  status: SourceStatus;
  isPrivateIntegration: boolean;
  domain: string | null;
  lastSync: LastSyncDto | null;
  /** One health for a private integration (HU-054); null for public sources. */
  health: IntegrationHealth | null;
}

export const toSourceDto = (
  row: {
    id: string;
    name: string;
    kind: SourceKind;
    status: SourceStatus;
    isPrivateIntegration: boolean;
    domain: string | null;
  },
  lastSync: LastSyncDto | null,
  health: IntegrationHealth | null = null,
): SourceDto => ({
  id: row.id,
  name: row.name,
  kind: row.kind,
  status: row.status,
  isPrivateIntegration: row.isPrivateIntegration,
  domain: row.domain,
  lastSync,
  health,
});
