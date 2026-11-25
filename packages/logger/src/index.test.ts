import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { REDACT_CENSOR, createLoggerOptions } from './index.js';

function captureLogger() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  const logger = pino(
    createLoggerOptions({ service: 'test', nodeEnv: 'test' }),
    stream,
  );
  return { logger, lines };
}

describe('logger redaction', () => {
  it('removes authorization and cookie headers', () => {
    const { logger, lines } = captureLogger();
    logger.info({
      req: {
        headers: {
          authorization: 'Bearer super-secret',
          cookie: 'session=abc123',
          'user-agent': 'vitest',
        },
      },
      res: { headers: { 'set-cookie': ['session=abc123'] } },
    });
    const out = lines.join('');
    expect(out).not.toContain('super-secret');
    expect(out).not.toContain('abc123');
    expect(out).toContain(REDACT_CENSOR);
    expect(out).toContain('vitest');
  });

  it('removes password and token fields at the top level and nested', () => {
    const { logger, lines } = captureLogger();
    logger.info({
      password: 'hunter2',
      token: 'tok-1',
      body: { password: 'hunter3', token: 'tok-2' },
      user: { credentials: { password: 'hunter4' } },
    });
    const out = lines.join('');
    for (const secret of ['hunter2', 'hunter3', 'hunter4', 'tok-1', 'tok-2']) {
      expect(out).not.toContain(secret);
    }
  });

  it('removes WooCommerce REST keys, in snake and camel case', () => {
    const { logger, lines } = captureLogger();
    logger.info({
      consumer_key: 'ck_top',
      consumer_secret: 'cs_top',
      req: { body: { consumer_key: 'ck_body', consumer_secret: 'cs_body' } },
      payload: { consumer_key: 'ck_nested', consumer_secret: 'cs_nested' },
      keys: { consumerKey: 'ck_camel', consumerSecret: 'cs_camel' },
      store: { keys: { consumerKey: 'ck_deep', consumerSecret: 'cs_deep' } },
    });
    const out = lines.join('');
    for (const secret of [
      'ck_top',
      'cs_top',
      'ck_body',
      'cs_body',
      'ck_nested',
      'cs_nested',
      'ck_camel',
      'cs_camel',
      'ck_deep',
      'cs_deep',
    ]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain(REDACT_CENSOR);
  });

  it('emits JSON with the service name and keeps normal fields', () => {
    const { logger, lines } = captureLogger();
    logger.info({ jobId: '42' }, 'hello');
    const parsed = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    expect(parsed).toMatchObject({
      service: 'test',
      jobId: '42',
      msg: 'hello',
    });
  });

  it('only enables pretty transport in development', () => {
    expect(
      createLoggerOptions({ service: 's', nodeEnv: 'production' }).transport,
    ).toBeUndefined();
    expect(
      createLoggerOptions({ service: 's', nodeEnv: 'development' }).transport,
    ).toBeDefined();
  });
});
