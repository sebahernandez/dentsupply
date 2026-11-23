import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import { PinoLogger } from 'nestjs-pino';
import type { PrismaClient } from '@dentsupply/db';
import { PRISMA } from './database.module.js';

const READINESS_TIMEOUT_MS = 2000;

export interface ReadinessBody {
  status: 'ok' | 'error';
  checks: { database: 'up' | 'down' };
}

@ApiTags('health')
@AllowAnonymous()
@Controller('health')
export class HealthController {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(HealthController.name);
  }

  /** Liveness: no dependencies. */
  @Get()
  @ApiOkResponse({
    schema: { example: { status: 'ok' } },
  })
  check(): { status: 'ok' } {
    return { status: 'ok' };
  }

  /** Readiness: verifies Postgres is reachable. */
  @Get('ready')
  @ApiOkResponse({
    schema: { example: { status: 'ok', checks: { database: 'up' } } },
  })
  @ApiServiceUnavailableResponse({
    schema: { example: { status: 'error', checks: { database: 'down' } } },
  })
  async ready(): Promise<ReadinessBody> {
    if (await this.databaseUp()) {
      return { status: 'ok', checks: { database: 'up' } };
    }
    const body: ReadinessBody = {
      status: 'error',
      checks: { database: 'down' },
    };
    throw new ServiceUnavailableException(body);
  }

  private async databaseUp(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.prisma.$queryRaw`SELECT 1`,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('readiness timeout')),
            READINESS_TIMEOUT_MS,
          );
        }),
      ]);
      return true;
    } catch (error) {
      // Log only the error class/code: driver messages can embed host details.
      const code = (error as { code?: unknown }).code;
      this.logger.warn(
        {
          check: 'database',
          errorName: (error as Error).name,
          errorCode: code,
        },
        'readiness check failed',
      );
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
