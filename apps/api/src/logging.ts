import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';
import { createLoggerOptions } from '@dentsupply/logger';
import { serializeRequest } from './request-log.js';

export const REQUEST_ID_HEADER = 'x-request-id';

/**
 * pino-http options of the API. Shared with the e2e setup, which swaps the
 * destination to capture the output and prove what is (not) logged.
 */
export function pinoHttpOptions(
  level?: string,
): NonNullable<Extract<Params['pinoHttp'], { serializers?: unknown }>> {
  return {
    ...createLoggerOptions({ service: 'api', ...(level ? { level } : {}) }),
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
  };
}
