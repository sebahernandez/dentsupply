import { Module } from '@nestjs/common';
import { IdentityCoreModule } from '../identity/identity-core.module.js';
import { ClinicAccessService } from './application/clinic-access.service.js';
import { ClinicsService } from './application/clinics.service.js';
import { InvitationsService } from './application/invitations.service.js';
import { MembersService } from './application/members.service.js';
import { CLOCK } from './application/ports/clock.port.js';
import { ClinicMembershipGuard } from './http/clinic-membership.guard.js';
import { ClinicsController } from './http/clinics.controller.js';
import {
  ClinicInvitationsController,
  InvitationLinksController,
} from './http/invitations.controller.js';
import { SystemClock } from './infrastructure/system-clock.js';

/**
 * Clinics, memberships and invitations (HU-012..HU-015). Authorization is
 * evaluated here, per clinic and per request; Better Auth only authenticates.
 */
@Module({
  imports: [IdentityCoreModule],
  controllers: [
    ClinicsController,
    ClinicInvitationsController,
    InvitationLinksController,
  ],
  providers: [
    { provide: CLOCK, useClass: SystemClock },
    ClinicAccessService,
    ClinicMembershipGuard,
    ClinicsService,
    MembersService,
    InvitationsService,
  ],
})
export class ClinicsModule {}
