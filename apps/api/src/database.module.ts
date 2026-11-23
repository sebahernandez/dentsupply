import {
  Global,
  Inject,
  Injectable,
  Module,
  OnModuleDestroy,
} from '@nestjs/common';
import { createPrismaClient, type PrismaClient } from '@dentsupply/db';

export const PRISMA = Symbol('PRISMA');

@Injectable()
class PrismaLifecycle implements OnModuleDestroy {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async onModuleDestroy(): Promise<void> {
    await this.prisma.$disconnect();
  }
}

@Global()
@Module({
  providers: [
    // Reads DATABASE_URL. The connection pool is lazy, so the API still boots
    // when Postgres is down and /health/ready reports it instead.
    { provide: PRISMA, useFactory: () => createPrismaClient() },
    PrismaLifecycle,
  ],
  exports: [PRISMA],
})
export class DatabaseModule {}
