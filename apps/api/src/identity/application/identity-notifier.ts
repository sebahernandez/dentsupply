import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  mailTemplates,
  type RenderedMail,
} from '../infrastructure/mail/mail-templates.js';
import { AUDIT, type AuditPort } from './ports/audit.port.js';
import { MAILER, type MailerPort } from './ports/mailer.port.js';
import { IDENTITY_CONFIG, type IdentityConfig } from '../identity.config.js';

export interface MailRecipient {
  id: string;
  email: string;
}

/**
 * Builds and sends identity emails. Delivery failures never throw: they are
 * audited (without the recipient or any link) and reported as `false`, so
 * callers never claim an email was sent when it was not.
 */
@Injectable()
export class IdentityNotifier {
  private readonly logger = new Logger(IdentityNotifier.name);

  constructor(
    @Inject(MAILER) private readonly mailer: MailerPort,
    @Inject(AUDIT) private readonly audit: AuditPort,
    @Inject(IDENTITY_CONFIG) private readonly config: IdentityConfig,
  ) {}

  private link(path: string, token: string): string {
    const url = new URL(path, this.config.webOrigin);
    url.searchParams.set('token', token);
    return url.toString();
  }

  private async deliver(
    template: string,
    actorUserId: string | null,
    to: string,
    mail: RenderedMail,
  ): Promise<boolean> {
    try {
      await this.mailer.send({ to, ...mail });
      return true;
    } catch (error) {
      this.logger.error(
        `mail delivery failed (${template}): ${(error as Error).name}`,
      );
      await this.audit.record({
        actorUserId,
        action: 'mail.delivery',
        result: 'failure',
        metadata: { template },
      });
      return false;
    }
  }

  sendVerification(user: MailRecipient, token: string): Promise<boolean> {
    return this.deliver(
      'verify-email',
      user.id,
      user.email,
      mailTemplates.verifyEmail(this.link('/verify-email', token)),
    );
  }

  sendPasswordReset(user: MailRecipient, token: string): Promise<boolean> {
    return this.deliver(
      'password-reset',
      user.id,
      user.email,
      mailTemplates.passwordReset(this.link('/reset-password', token)),
    );
  }

  sendCreatePassword(user: MailRecipient, token: string): Promise<boolean> {
    return this.deliver(
      'create-password',
      user.id,
      user.email,
      mailTemplates.createPassword(this.link('/reset-password', token)),
    );
  }

  sendPasswordChanged(user: MailRecipient): Promise<boolean> {
    return this.deliver(
      'password-changed',
      user.id,
      user.email,
      mailTemplates.passwordChanged(),
    );
  }

  sendGoogleSignInNotice(user: MailRecipient): Promise<boolean> {
    return this.deliver(
      'google-sign-in-notice',
      user.id,
      user.email,
      mailTemplates.googleSignInNotice(),
    );
  }

  sendEmailChangeConfirmation(
    userId: string,
    newEmail: string,
    token: string,
  ): Promise<boolean> {
    return this.deliver(
      'email-change-confirmation',
      userId,
      newEmail,
      mailTemplates.emailChangeConfirmation(
        this.link('/confirm-email-change', token),
      ),
    );
  }

  sendEmailChangeRequestedNotice(
    user: MailRecipient,
    newEmail: string,
  ): Promise<boolean> {
    return this.deliver(
      'email-change-requested-notice',
      user.id,
      user.email,
      mailTemplates.emailChangeRequestedNotice(newEmail),
    );
  }

  sendEmailChangedNotice(
    userId: string,
    oldEmail: string,
    newEmail: string,
  ): Promise<boolean> {
    return this.deliver(
      'email-changed-notice',
      userId,
      oldEmail,
      mailTemplates.emailChangedNotice(newEmail),
    );
  }

  /** Clinic invitation link (HU-013). The same mail whether or not an account exists. */
  sendClinicInvitation(input: {
    actorUserId: string;
    to: string;
    clinicName: string;
    role: 'ADMIN' | 'MEMBER';
    token: string;
  }): Promise<boolean> {
    return this.deliver(
      'clinic-invitation',
      input.actorUserId,
      input.to,
      mailTemplates.clinicInvitation(
        input.clinicName,
        input.role,
        this.link('/accept-invitation', input.token),
      ),
    );
  }

  /** Staff alert for a new supplier request (HU-038). No secrets in it. */
  sendSupplierRequestSubmitted(input: {
    to: string;
    legalName: string;
    rut: string;
  }): Promise<boolean> {
    return this.deliver(
      'supplier-request-submitted',
      null,
      input.to,
      mailTemplates.supplierRequestSubmitted({
        legalName: input.legalName,
        rut: input.rut,
        link: new URL(
          '/platform/supplier-requests',
          this.config.webOrigin,
        ).toString(),
      }),
    );
  }

  sendSupplierRequestApproved(input: {
    to: string;
    legalName: string;
  }): Promise<boolean> {
    return this.deliver(
      'supplier-request-approved',
      null,
      input.to,
      mailTemplates.supplierRequestApproved({
        legalName: input.legalName,
        link: new URL('/supplier', this.config.webOrigin).toString(),
      }),
    );
  }

  /** The reason is the one the staff typed for the requester. */
  sendSupplierRequestRejected(input: {
    to: string;
    legalName: string;
    reason: string;
  }): Promise<boolean> {
    return this.deliver(
      'supplier-request-rejected',
      null,
      input.to,
      mailTemplates.supplierRequestRejected(input),
    );
  }

  /** Supplier invitation link (HU-041), same mail whether or not an account exists. */
  sendSupplierInvitation(input: {
    actorUserId: string;
    to: string;
    supplierName: string;
    role: 'OWNER' | 'MANAGER' | 'VIEWER';
    token: string;
  }): Promise<boolean> {
    return this.deliver(
      'supplier-invitation',
      input.actorUserId,
      input.to,
      mailTemplates.supplierInvitation(
        input.supplierName,
        input.role,
        this.link('/accept-supplier-invitation', input.token),
      ),
    );
  }
}
