import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { ClinicRole } from '@dentsupply/db';
import { RequireAccountType } from '../../identity/http/account-type.guard.js';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../../identity/http/identity-context.js';
import { uuidSchema } from '../../identity/http/schemas.js';
import { ClinicsService } from '../application/clinics.service.js';
import { MembersService } from '../application/members.service.js';
import { ClinicAccess, CurrentMembership } from './clinic-context.js';
import type { ClinicMembershipContext } from './clinic-request.js';
import {
  changeRoleSchema,
  createClinicSchema,
  updateClinicSchema,
} from './schemas.js';

/**
 * Clinics and their members. Every `:clinicId` route is authorized per request
 * by ClinicMembershipGuard: outsiders get the same 404 as a nonexistent clinic.
 */
@ApiTags('clinics')
@Controller('clinics')
@RequireAccountType('PROFESSIONAL')
export class ClinicsController {
  constructor(
    @Inject(ClinicsService) private readonly clinics: ClinicsService,
    @Inject(MembersService) private readonly members: MembersService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body({ schema: createClinicSchema })
    body: { name: string; rut?: string | null },
  ) {
    return { clinic: await this.clinics.create(identity, body) };
  }

  @Get()
  async listMine(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return { clinics: await this.clinics.listMine(identity.user.id) };
  }

  @Get(':clinicId')
  @ClinicAccess()
  async get(@CurrentMembership() membership: ClinicMembershipContext) {
    return {
      clinic: {
        ...(await this.clinics.get(membership.clinicId)),
        role: membership.role,
      },
    };
  }

  @Patch(':clinicId')
  @ClinicAccess('ADMIN')
  async update(
    @CurrentMembership() membership: ClinicMembershipContext,
    @Body({ schema: updateClinicSchema })
    body: { name?: string; rut?: string | null },
  ) {
    return {
      clinic: await this.clinics.update(
        membership.userId,
        membership.clinicId,
        body,
      ),
    };
  }

  @Get(':clinicId/members')
  @ClinicAccess()
  async listMembers(@CurrentMembership() membership: ClinicMembershipContext) {
    return { members: await this.members.list(membership.clinicId) };
  }

  @Patch(':clinicId/members/:memberId')
  @ClinicAccess('ADMIN')
  async changeRole(
    @CurrentMembership() membership: ClinicMembershipContext,
    @Param('memberId', { schema: uuidSchema }) memberId: string,
    @Body({ schema: changeRoleSchema }) body: { role: ClinicRole },
  ) {
    return {
      member: await this.members.changeRole(
        membership.userId,
        membership.clinicId,
        memberId,
        body.role,
      ),
    };
  }

  @Delete(':clinicId/members/:memberId')
  @ClinicAccess('ADMIN')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeMember(
    @CurrentMembership() membership: ClinicMembershipContext,
    @Param('memberId', { schema: uuidSchema }) memberId: string,
  ): Promise<void> {
    await this.members.remove(membership.userId, membership.clinicId, memberId);
  }

  @Post(':clinicId/leave')
  @ClinicAccess()
  @HttpCode(HttpStatus.NO_CONTENT)
  async leave(
    @CurrentMembership() membership: ClinicMembershipContext,
  ): Promise<void> {
    await this.members.leave(membership.userId, membership.clinicId);
  }
}
