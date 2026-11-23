import {
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import {
  AUDIT,
  type AuditPort,
} from '../../identity/application/ports/audit.port.js';
import { apiError } from '../../identity/http/api-error.js';
import type { AuthenticatedIdentity } from '../../identity/http/identity-context.js';
import { toClinicDto, type ClinicDto, type MyClinicDto } from './clinic-dto.js';

@Injectable()
export class ClinicsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AUDIT) private readonly audit: AuditPort,
  ) {}

  /** HU-012: a verified professional with a complete profile creates a clinic. */
  async create(
    identity: AuthenticatedIdentity,
    input: { name: string; rut?: string | null },
  ): Promise<MyClinicDto> {
    if (!identity.user.emailVerified || identity.user.specialty === null) {
      throw apiError(
        HttpStatus.FORBIDDEN,
        'CLINIC_CREATION_NOT_ALLOWED',
        'Necesitas una cuenta verificada con tu especialidad completa para crear una clínica.',
      );
    }
    const clinic = await this.prisma.clinic.create({
      data: {
        name: input.name,
        rut: input.rut ?? null,
        memberships: { create: { userId: identity.user.id, role: 'ADMIN' } },
      },
      include: { memberships: true },
    });
    await this.audit.record({
      actorUserId: identity.user.id,
      action: 'clinic.create',
      result: 'success',
      targetType: 'clinic',
      targetId: clinic.id,
      metadata: { role: 'ADMIN' },
    });
    return {
      ...toClinicDto(clinic),
      role: 'ADMIN',
      joinedAt: clinic.memberships[0]!.joinedAt,
    };
  }

  /** The caller's clinics, each with the caller's own role in it. */
  async listMine(userId: string): Promise<MyClinicDto[]> {
    const rows = await this.prisma.clinicMembership.findMany({
      where: { userId },
      orderBy: { joinedAt: 'asc' },
      include: { clinic: true },
    });
    return rows.map((row) => ({
      ...toClinicDto(row.clinic),
      role: row.role,
      joinedAt: row.joinedAt,
    }));
  }

  async get(clinicId: string): Promise<ClinicDto> {
    const clinic = await this.prisma.clinic.findUnique({
      where: { id: clinicId },
    });
    if (!clinic) throw new NotFoundException();
    return toClinicDto(clinic);
  }

  async update(
    actorUserId: string,
    clinicId: string,
    input: { name?: string; rut?: string | null },
  ): Promise<ClinicDto> {
    const clinic = await this.prisma.clinic.update({
      where: { id: clinicId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.rut !== undefined ? { rut: input.rut } : {}),
      },
    });
    await this.audit.record({
      actorUserId,
      action: 'clinic.update',
      result: 'success',
      targetType: 'clinic',
      targetId: clinicId,
      // Field names only, never the values.
      metadata: {
        fields: [
          ...(input.name !== undefined ? ['name'] : []),
          ...(input.rut !== undefined ? ['rut'] : []),
        ],
      },
    });
    return toClinicDto(clinic);
  }
}
