import { ServiceUnavailableException } from '@nestjs/common';
import type { PinoLogger } from 'nestjs-pino';
import type { PrismaClient } from '@dentsupply/db';
import { HealthController } from './health.controller.js';

function build(queryRaw: () => Promise<unknown>) {
  const prisma = { $queryRaw: queryRaw } as unknown as PrismaClient;
  const logger = {
    setContext: () => undefined,
    warn: () => undefined,
  } as unknown as PinoLogger;
  return new HealthController(prisma, logger);
}

describe('HealthController', () => {
  it('liveness returns status ok without touching dependencies', () => {
    const controller = build(() => Promise.reject(new Error('unused')));
    expect(controller.check()).toEqual({ status: 'ok' });
  });

  it('readiness is ok when the database answers', async () => {
    const controller = build(() => Promise.resolve([{ '?column?': 1 }]));
    await expect(controller.ready()).resolves.toEqual({
      status: 'ok',
      checks: { database: 'up' },
    });
  });

  it('readiness is 503 without error details when the database fails', async () => {
    const controller = build(() =>
      Promise.reject(new Error('connect ECONNREFUSED postgresql://u:secret@h')),
    );
    const error = await controller.ready().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    const exception = error as ServiceUnavailableException;
    expect(exception.getStatus()).toBe(503);
    expect(exception.getResponse()).toEqual({
      status: 'error',
      checks: { database: 'down' },
    });
  });
});
