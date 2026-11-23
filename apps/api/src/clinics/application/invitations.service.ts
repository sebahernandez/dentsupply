import { randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { Prisma, type ClinicRole, type PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import { IdentityNotifier } from '../../identity/application/identity-notifier.js';
import {
  AUDIT,
  type AuditPort,
} from '../../identity/application/ports/audit.port.js';
import { normalizeEmail } from '../../identity/domain/email.js';
import { apiError } from '../../identity/http/api-error.js';
import type { AuthenticatedIdentity } from '../../identity/http/identity-context.js';
import { hashToken } from '../../identity/infrastructure/persistence/one-time-token.service.js';
import { ClinicAccessService, lockClinic } from './clinic-access.service.js';
import { toInvitationDto, type InvitationDto } from './clinic-dto.js';
import { CLOCK, type Clock } from './ports/clock.port.js';

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const invalidInvitation = () =>
  apiError(
    HttpStatus.BAD_REQUEST,
    'INVALID_INVITATION',
    'La invitación no es válida: venció, fue revocada, ya se usó o el enlace fue alterado.',
  );

export type InvitationLookup =
  { valid: true; clinicName: string; role: ClinicRole } | { valid: false };

const newToken = () => randomBytes(32).toString('base64url');

@Injectable()
export class InvitationsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AUDIT) private readonly audit: AuditPort,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(IdentityNotifier) private readonly notifier: IdentityNotifier,
    @Inject(ClinicAccessService) private readonly access: ClinicAccessService,
  ) {}

  /** Pending, rejected and expired invitations (accepted ones became members). */
  async list(clinicId: string): Promise<InvitationDto[]> {
    const rows = await this.prisma.clinicInvitation.findMany({
      where: { clinicId, status: { in: ['PENDING', 'REJECTED'] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    const now = this.clock.now();
    return rows.map((row) => toInvitationDto(row, now));
  }

  /**
   * HU-013. The response never depends on whether an account exists for the
   * email. Inviting an email that already has a pending invitation replaces
   * its link (the previous one stops working).
   */
  async invite(
    actorUserId: string,
    clinicId: string,
    input: { email: string; role: ClinicRole },
  ): Promise<InvitationDto> {
    const email = normalizeEmail(input.email);
    const token = newToken();
    const now = this.clock.now();
    const { row, clinicName, created } = await this.access.withClinicLock(
      clinicId,
      actorUserId,
      true,
      async (tx) => {
        const member = await tx.clinicMembership.findFirst({
          where: { clinicId, user: { email } },
          select: { id: true },
        });
        if (member) {
          throw apiError(
            HttpStatus.CONFLICT,
            'ALREADY_MEMBER',
            'Ese correo ya pertenece a un miembro de la clínica.',
          );
        }
        const clinic = await tx.clinic.findUniqueOrThrow({
          where: { id: clinicId },
          select: { name: true },
        });
        const data = {
          role: input.role,
          tokenHash: hashToken(token),
          expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
          invitedById: actorUserId,
        };
        const pending = await tx.clinicInvitation.findFirst({
          where: { clinicId, email, status: 'PENDING' },
        });
        const invitation = pending
          ? await tx.clinicInvitation.update({
              where: { id: pending.id },
              data,
            })
          : await tx.clinicInvitation.create({
              data: { ...data, clinicId, email, createdAt: now },
            });
        return {
          row: invitation,
          clinicName: clinic.name,
          created: !pending,
        };
      },
    );
    await this.notifier.sendClinicInvitation({
      actorUserId,
      to: email,
      clinicName,
      role: input.role,
      token,
    });
    await this.audit.record({
      actorUserId,
      action: created ? 'clinic.invitation.create' : 'clinic.invitation.resend',
      result: 'success',
      targetType: 'clinic',
      targetId: clinicId,
      metadata: { invitationId: row.id, role: input.role },
    });
    return toInvitationDto(row, now);
  }

  /** New link, new 7 days; the previous link stops working. */
  async resend(
    actorUserId: string,
    clinicId: string,
    invitationId: string,
  ): Promise<InvitationDto> {
    const token = newToken();
    const now = this.clock.now();
    const { row, clinicName } = await this.access.withClinicLock(
      clinicId,
      actorUserId,
      true,
      async (tx) => {
        const invitation = await this.findPending(tx, clinicId, invitationId);
        const updated = await tx.clinicInvitation.update({
          where: { id: invitation.id },
          data: {
            tokenHash: hashToken(token),
            expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
            invitedById: actorUserId,
          },
          include: { clinic: { select: { name: true } } },
        });
        return { row: updated, clinicName: updated.clinic.name };
      },
    );
    await this.notifier.sendClinicInvitation({
      actorUserId,
      to: row.email,
      clinicName,
      role: row.role,
      token,
    });
    await this.audit.record({
      actorUserId,
      action: 'clinic.invitation.resend',
      result: 'success',
      targetType: 'clinic',
      targetId: clinicId,
      metadata: { invitationId },
    });
    return toInvitationDto(row, now);
  }

  async revoke(
    actorUserId: string,
    clinicId: string,
    invitationId: string,
  ): Promise<void> {
    const now = this.clock.now();
    await this.access.withClinicLock(
      clinicId,
      actorUserId,
      true,
      async (tx) => {
        const invitation = await this.findPending(tx, clinicId, invitationId);
        await tx.clinicInvitation.update({
          where: { id: invitation.id },
          data: { status: 'REVOKED', resolvedAt: now },
        });
      },
    );
    await this.audit.record({
      actorUserId,
      action: 'clinic.invitation.revoke',
      result: 'success',
      targetType: 'clinic',
      targetId: clinicId,
      metadata: { invitationId },
    });
  }

  private async findPending(
    tx: Prisma.TransactionClient,
    clinicId: string,
    invitationId: string,
  ) {
    const invitation = await tx.clinicInvitation.findFirst({
      where: { id: invitationId, clinicId },
    });
    // Another clinic's invitation looks nonexistent.
    if (!invitation)
      throw apiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'No encontrado.');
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
  async lookup(token: string): Promise<InvitationLookup> {
    const invitation = await this.prisma.clinicInvitation.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { clinic: { select: { name: true } } },
    });
    if (!this.isUsable(invitation)) return { valid: false };
    return {
      valid: true,
      clinicName: invitation.clinic.name,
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
   * Resolves a link for the signed-in account: the link must be live and
   * bound to this account's verified email. A mismatch leaves the invitation
   * untouched.
   */
  private async resolveForRecipient(
    identity: AuthenticatedIdentity,
    token: string,
  ) {
    const invitation = await this.prisma.clinicInvitation.findUnique({
      where: { tokenHash: hashToken(token) },
    });
    if (!this.isUsable(invitation)) throw invalidInvitation();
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

  /** HU-013/HU-014: becomes a member with the invited role, link consumed. */
  async accept(
    identity: AuthenticatedIdentity,
    token: string,
  ): Promise<{ clinicId: string; role: ClinicRole }> {
    const invitation = await this.resolveForRecipient(identity, token);
    const now = this.clock.now();
    try {
      await this.prisma.$transaction(async (tx) => {
        await lockClinic(tx, invitation.clinicId);
        // Single-use guard: of two concurrent accepts only one claims it.
        const claimed = await tx.clinicInvitation.updateMany({
          where: {
            id: invitation.id,
            tokenHash: invitation.tokenHash,
            status: 'PENDING',
            expiresAt: { gt: now },
          },
          data: { status: 'ACCEPTED', resolvedAt: now },
        });
        if (claimed.count !== 1) throw invalidInvitation();
        await tx.clinicMembership.create({
          data: {
            clinicId: invitation.clinicId,
            userId: identity.user.id,
            role: invitation.role,
            joinedAt: now,
          },
        });
      });
    } catch (error) {
      // The unique (clinicId, userId) constraint is the last line of defense.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw apiError(
          HttpStatus.CONFLICT,
          'ALREADY_MEMBER',
          'Ya eres miembro de esta clínica.',
        );
      }
      throw error;
    }
    await this.audit.record({
      actorUserId: identity.user.id,
      action: 'clinic.invitation.accept',
      result: 'success',
      targetType: 'clinic',
      targetId: invitation.clinicId,
      metadata: { invitationId: invitation.id, role: invitation.role },
    });
    return { clinicId: invitation.clinicId, role: invitation.role };
  }

  async reject(identity: AuthenticatedIdentity, token: string): Promise<void> {
    const invitation = await this.resolveForRecipient(identity, token);
    const now = this.clock.now();
    const claimed = await this.prisma.clinicInvitation.updateMany({
      where: {
        id: invitation.id,
        tokenHash: invitation.tokenHash,
        status: 'PENDING',
        expiresAt: { gt: now },
      },
      data: { status: 'REJECTED', resolvedAt: now },
    });
    if (claimed.count !== 1) throw invalidInvitation();
    await this.audit.record({
      actorUserId: identity.user.id,
      action: 'clinic.invitation.reject',
      result: 'success',
      targetType: 'clinic',
      targetId: invitation.clinicId,
      metadata: { invitationId: invitation.id },
    });
  }
}
