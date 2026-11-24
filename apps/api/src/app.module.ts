import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { createLoggerOptions } from '@dentsupply/logger';
import { DatabaseModule } from './database.module.js';
import { HealthController } from './health.controller.js';
import { serializeRequest } from './request-log.js';
import { CatalogReviewModule } from './catalog-review/catalog-review.module.js';
import { ClinicsModule } from './clinics/clinics.module.js';
import { IdentityModule } from './identity/identity.module.js';

const REQUEST_ID_HEADER = 'x-request-id';

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: {
        ...createLoggerOptions({ service: 'api' }),
        serializers: { req: serializeRequest },
        // Reuse an upstream request id when present, otherwise generate one.
        genReqId: (req: IncomingMessage, res: ServerResponse) => {
          const incoming = req.headers[REQUEST_ID_HEADER];
          const id =
            typeof incoming === 'string' && /^[\w.-]{1,128}$/.test(incoming)
              ? incoming
              : randomUUID();
          res.setHeader(REQUEST_ID_HEADER, id);
          return id;
        },
      },
    }),
    DatabaseModule,
    IdentityModule,
    ClinicsModule,
    CatalogReviewModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
