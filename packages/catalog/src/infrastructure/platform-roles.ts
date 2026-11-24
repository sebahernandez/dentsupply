import { Prisma, type PlatformRole, type PrismaClient } from '@dentsupply/db';

export class PlatformRoleError extends Error {
  constructor(
    readonly code: 'USER_NOT_FOUND' | 'USER_NOT_VERIFIED' | 'UNKNOWN_ROLE',
    message: string,
  ) {
    super(message);
    this.name = 'PlatformRoleError';
  }
}

export const PLATFORM_ROLES: readonly PlatformRole[] = [
  'CATALOG_REVIEWER',
  'PLATFORM_ADMIN',
];

export function parsePlatformRole(value: string | undefined): PlatformRole {
  const role = PLATFORM_ROLES.find((r) => r === value);
  if (!role) {
    throw new PlatformRoleError(
      'UNKNOWN_ROLE',
      `Unknown role. Use one of: ${PLATFORM_ROLES.join(', ')}`,
    );
  }
  return role;
}

export interface RoleChange {
  userId: string;
  role: PlatformRole;
  /** False when the user already had (or never had) the role. */
  changed: boolean;
}

/**
 * Platform roles of DentSupply staff (HU-029). They are granted and revoked
 * ONLY here, from the admin CLI run on the server: no HTTP route exists for
 * it. Every change is audited with the OS user that ran the script.
 */
export class PlatformRoles {
  constructor(private readonly prisma: PrismaClient) {}

  async grant(
    email: string,
    role: PlatformRole,
    operator: string,
  ): Promise<RoleChange> {
    const user = await this.findUser(email);
    if (!user.emailVerified) {
      throw new PlatformRoleError(
        'USER_NOT_VERIFIED',
        'The account email is not verified',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.platformRoleAssignment.findUnique({
        where: { userId_role: { userId: user.id, role } },
      });
      if (existing) return { userId: user.id, role, changed: false };
      await tx.platformRoleAssignment.create({
        data: { userId: user.id, role },
      });
      await tx.auditEvent.create({
        data: {
          action: 'platform_role.granted',
          result: 'success',
          targetType: 'user',
          targetId: user.id,
          metadata: { role, operator } as Prisma.InputJsonObject,
        },
      });
      return { userId: user.id, role, changed: true };
    });
  }

  async revoke(
    email: string,
    role: PlatformRole,
    operator: string,
  ): Promise<RoleChange> {
    const user = await this.findUser(email);
    return this.prisma.$transaction(async (tx) => {
      const removed = await tx.platformRoleAssignment.deleteMany({
        where: { userId: user.id, role },
      });
      if (removed.count === 0) return { userId: user.id, role, changed: false };
      await tx.auditEvent.create({
        data: {
          action: 'platform_role.revoked',
          result: 'success',
          targetType: 'user',
          targetId: user.id,
          metadata: { role, operator } as Prisma.InputJsonObject,
        },
      });
      return { userId: user.id, role, changed: true };
    });
  }

  async list(): Promise<
    { email: string; role: PlatformRole; grantedAt: Date }[]
  > {
    const rows = await this.prisma.platformRoleAssignment.findMany({
      include: { user: { select: { email: true } } },
      orderBy: { grantedAt: 'asc' },
    });
    return rows.map((r) => ({
      email: r.user.email,
      role: r.role,
      grantedAt: r.grantedAt,
    }));
  }

  /** Per-request check used by the API guard. */
  async has(userId: string, role: PlatformRole): Promise<boolean> {
    return (
      (await this.prisma.platformRoleAssignment.count({
        where: { userId, role },
      })) > 0
    );
  }

  private async findUser(email: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      select: { id: true, emailVerified: true },
    });
    if (!user)
      throw new PlatformRoleError(
        'USER_NOT_FOUND',
        'No account has that email',
      );
    return user;
  }
}
