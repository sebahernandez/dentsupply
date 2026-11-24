import { randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type PrismaClient, type SupplierRole } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import { IdentityNotifier } from '../../identity/application/identity-notifier.js';
import {
  AUDIT,
  type AuditPort,
} from '../../identity/application/ports/audit.port.js';
import { normalizeEmail } from '../../identity/domain/email.js';
import { apiError } from '../../identity/http/api-error.js';
import type { AuthenticatedIdentity } from '../../identity/http/identity-context.js';
import { hashToken } from '../../identity/infrastructure/persistence/one-time-token.service.js';
import {
  lockSupplier,
  SupplierAccessService,
} from './supplier-access.service.js';
import { toInvitationDto, type InvitationDto } from './supplier-dto.js';
import {
  alreadySupplierMember,
  invalidSupplierInvitation,
  isAnyUniqueViolation,
  notFound,
} from './supplier-errors.js';

export const SUPPLIER_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type SupplierInvitationLookup =
  { valid: true; supplierName: string; role: SupplierRole } | { valid: false };

const newToken = () => randomBytes(32).toString('base64url');

/** HU-041: single-use, 7-day, email-bound invitations to a supplier. */
@Injectable()
export class SupplierInvitationsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AUDIT) private readonly audit: AuditPort,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IdentityNotifier) private readonly notifier: IdentityNotifier,
    @Inject(SupplierAccessService)
    private readonly access: SupplierAccessService,
  ) {}

  /** Pending, rejected and expired invitations (accepted ones became members). */
  async list(supplierId: string): Promise<InvitationDto[]> {
    const rows = await this.prisma.supplierInvitation.findMany({
      where: { supplierId, status: { in: ['PENDING', 'REJECTED'] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    const now = this.clock.now();
    return rows.map((row) => toInvitationDto(row, now));
  }

  /**
   * The response never depends on whether an account exists for the email.
   * Inviting an email that already has a pending invitation replaces its link.
   */
  async invite(
    actorUserId: string,
    supplierId: string,
    input: { email: string; role: SupplierRole },
  ): Promise<InvitationDto> {
    const email = normalizeEmail(input.email);
    const token = newToken();
    const now = this.clock.now();
    const { row, supplierName, created } = await this.access.withSupplierLock(
      supplierId,
      actorUserId,
      'invitations.manage',
      async (tx) => {
        const member = await tx.supplierMembership.findFirst({
          where: { supplierId, user: { email } },
          select: { id: true },
        });
        if (member) {
          throw apiError(
            HttpStatus.CONFLICT,
            'ALREADY_MEMBER',
            'Ese correo ya pertenece a un miembro del proveedor.',
          );
        }
        const supplier = await tx.supplier.findUniqueOrThrow({
          where: { id: supplierId },
          select: { name: true },
        });
        const data = {
          role: input.role,
          tokenHash: hashToken(token),
          expiresAt: new Date(now.getTime() + SUPPLIER_INVITATION_TTL_MS),
          invitedById: actorUserId,
        };
        const pending = await tx.supplierInvitation.findFirst({
          where: { supplierId, email, status: 'PENDING' },
        });
        const invitation = pending
          ? await tx.supplierInvitation.update({
              where: { id: pending.id },
              data,
            })
          : await tx.supplierInvitation.create({
              data: { ...data, supplierId, email, createdAt: now },
            });
        return {
          row: invitation,
          supplierName: supplier.name,
          created: !pending,
        };
      },
    );
    await this.notifier.sendSupplierInvitation({
      actorUserId,
      to: email,
      supplierName,
      role: input.role,
      token,
    });
    await this.audit.record({
      actorUserId,
      action: created
        ? 'supplier.invitation.create'
        : 'supplier.invitation.resend',
      result: 'success',
      targetType: 'supplier',
      targetId: supplierId,
      metadata: { invitationId: row.id, role: input.role },
    });
    return toInvitationDto(row, now);
  }

  /** New link, new 7 days; the previous link stops working. */
  async resend(
    actorUserId: string,
    supplierId: string,
    invitationId: string,
  ): Promise<InvitationDto> {
    const token = newToken();
    const now = this.clock.now();
    const { row, supplierName } = await this.access.withSupplierLock(
      supplierId,
      actorUserId,
      'invitations.manage',
      async (tx) => {
        const invitation = await this.findPending(tx, supplierId, invitationId);
        const updated = await tx.supplierInvitation.update({
          where: { id: invitation.id },
          data: {
            tokenHash: hashToken(token),
            expiresAt: new Date(now.getTime() + SUPPLIER_INVITATION_TTL_MS),
            invitedById: actorUserId,
          },
          include: { supplier: { select: { name: true } } },
        });
        return { row: updated, supplierName: updated.supplier.name };
      },
    );
    await this.notifier.sendSupplierInvitation({
      actorUserId,
      to: row.email,
      supplierName,
      role: row.role,
      token,
    });
    await this.audit.record({
      actorUserId,
      action: 'supplier.invitation.resend',
      result: 'success',
      targetType: 'supplier',
      targetId: supplierId,
      metadata: { invitationId },
    });
    return toInvitationDto(row, now);
  }

  async revoke(
    actorUserId: string,
    supplierId: string,
    invitationId: string,
  ): Promise<void> {
    const now = this.clock.now();
    await this.access.withSupplierLock(
      supplierId,
      actorUserId,
      'invitations.manage',
      async (tx) => {
        const invitation = await this.findPending(tx, supplierId, invitationId);
        await tx.supplierInvitation.update({
          where: { id: invitation.id },
          data: { status: 'REVOKED', resolvedAt: now },
        });
      },
    );
    await this.audit.record({
      actorUserId,
      action: 'supplier.invitation.revoke',
      result: 'success',
      targetType: 'supplier',
      targetId: supplierId,
      metadata: { invitationId },
    });
  }

  private async findPending(
    tx: Prisma.TransactionClient,
    supplierId: string,
    invitationId: string,
  ) {
    const invitation = await tx.supplierInvitation.findFirst({
      where: { id: invitationId, supplierId },
    });
    // Another supplier's invitation looks nonexistent.
    if (!invitation) throw notFound();
    if (invitation.status !== 'PENDING') {
      throw apiError(
        HttpStatus.CONFLICT,
        'INVITATION_NOT_PENDING',
        'La invitación ya no está pendiente.',
      );
    }
    return invitation;
  }

  /** Public: tells the holder of a link whether it is usable, nothing more. */
  async lookup(token: string): Promise<SupplierInvitationLookup> {
    const invitation = await this.prisma.supplierInvitation.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { supplier: { select: { name: true } } },
    });
    if (!this.isUsable(invitation)) return { valid: false };
    return {
      valid: true,
      supplierName: invitation.supplier.name,
      role: invitation.role,
    };
  }

  private isUsable<T extends { status: string; expiresAt: Date }>(
    invitation: T | null,
  ): invitation is T {
    return (
      invitation !== null &&
      invitation.status === 'PENDING' &&
      invitation.expiresAt.getTime() > this.clock.now().getTime()
    );
  }

  /**
   * The link must be live and bound to this account's verified email. A
   * mismatch leaves the invitation untouched. The account type was already
   * checked by the route (only SUPPLIER accounts get here).
   */
  private async resolveForRecipient(
    identity: AuthenticatedIdentity,
    token: string,
  ) {
    const invitation = await this.prisma.supplierInvitation.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (!this.isUsable(invitation)) throw invalidSupplierInvitation();
    if (
      !identity.user.emailVerified ||
      normalizeEmail(identity.user.email) !== invitation.email
    ) {
      throw apiError(
        HttpStatus.FORBIDDEN,
        'INVITATION_EMAIL_MISMATCH',
        'Esta invitación fue enviada a otro correo. Inicia sesión con una cuenta verificada con el correo invitado.',
      );
    }
    return invitation;
  }

  /**
   * Becomes a member with the invited role, link consumed. A SUPPLIER account
   * belongs to one supplier only: if it already has one the invitation stays
   * pending and nothing changes.
   */
  async accept(
    identity: AuthenticatedIdentity,
    token: string,
  ): Promise<{ supplierId: string; role: SupplierRole }> {
    const invitation = await this.resolveForRecipient(identity, token);
    const now = this.clock.now();
    try {
      await this.prisma.$transaction(async (tx) => {
        await lockSupplier(tx, invitation.supplierId);
        const existing = await tx.supplierMembership.findUnique({
          where: { userId: identity.user.id },
          select: { id: true },
        });
        if (existing) throw alreadySupplierMember();
        // Single-use guard: of two concurrent accepts only one claims it.
        const claimed = await tx.supplierInvitation.updateMany({
          where: {
            id: invitation.id,
            tokenHash: invitation.tokenHash,
            status: 'PENDING',
            expiresAt: { gt: now },
          },
          data: { status: 'ACCEPTED', resolvedAt: now },
        });
        if (claimed.count !== 1) throw invalidSupplierInvitation();
        await tx.supplierMembership.create({
          data: {
            supplierId: invitation.supplierId,
            userId: identity.user.id,
            role: invitation.role,
            joinedAt: now,
          },
        });
      });
    } catch (error) {
      // The unique userId constraint is the last line of defense.
      if (isAnyUniqueViolation(error)) throw alreadySupplierMember();
      throw error;
    }
    await this.audit.record({
      actorUserId: identity.user.id,
      action: 'supplier.invitation.accept',
      result: 'success',
      targetType: 'supplier',
      targetId: invitation.supplierId,
      metadata: { invitationId: invitation.id, role: invitation.role },
    });
    return { supplierId: invitation.supplierId, role: invitation.role };
  }

  async reject(identity: AuthenticatedIdentity, token: string): Promise<void> {
    const invitation = await this.resolveForRecipient(identity, token);
    const now = this.clock.now();
    const claimed = await this.prisma.supplierInvitation.updateMany({
      where: {
        id: invitation.id,
        tokenHash: invitation.tokenHash,
        status: 'PENDING',
        expiresAt: { gt: now },
      },
      data: { status: 'REJECTED', resolvedAt: now },
    });
    if (claimed.count !== 1) throw invalidSupplierInvitation();
    await this.audit.record({
      actorUserId: identity.user.id,
      action: 'supplier.invitation.reject',
      result: 'success',
      targetType: 'supplier',
      targetId: invitation.supplierId,
      metadata: { invitationId: invitation.id },
    });
  }
}
