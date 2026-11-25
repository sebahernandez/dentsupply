import { createRequire } from 'node:module';
import pino, { type Logger, type LoggerOptions } from 'pino';

const require = createRequire(import.meta.url);

/**
 * Paths (pino redact syntax) whose values must never reach the logs.
 * Shared by every service so secrets are handled the same way everywhere.
 */
export const REDACT_PATHS: readonly string[] = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["set-cookie"]',
  // Shopify webhook signature and access token headers (HU-031).
  'req.headers["x-shopify-hmac-sha256"]',
  'req.headers["x-shopify-access-token"]',
  // WooCommerce REST keys (HU-032): in a callback body or in memory.
  'req.body.consumer_key',
  'req.body.consumer_secret',
  'consumer_key',
  'consumer_secret',
  'consumerKey',
  'consumerSecret',
  '*.consumer_key',
  '*.consumer_secret',
  '*.consumerKey',
  '*.consumerSecret',
  '*.*.consumerKey',
  '*.*.consumerSecret',
  'res.headers["set-cookie"]',
  'password',
  'token',
  '*.password',
  '*.token',
  '*.*.password',
  '*.*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.secret',
];

export const REDACT_CENSOR = '[REDACTED]';

export interface LoggerConfig {
  /** Service name added to every log line, e.g. "api" or "worker". */
  service: string;
  /** Defaults to process.env.LOG_LEVEL, then "info". */
  level?: string;
  /** Defaults to process.env.NODE_ENV. Pretty output only for "development". */
  nodeEnv?: string;
}

export function createLoggerOptions(config: LoggerConfig): LoggerOptions {
  const level = config.level ?? process.env.LOG_LEVEL ?? 'info';
  const nodeEnv = config.nodeEnv ?? process.env.NODE_ENV;

  const options: LoggerOptions = {
    level,
    base: { service: config.service },
    redact: { paths: [...REDACT_PATHS], censor: REDACT_CENSOR },
  };

  if (nodeEnv === 'development') {
    options.transport = {
      target: require.resolve('pino-pretty'),
      options: { colorize: true, singleLine: false },
    };
  }

  return options;
}

export function createLogger(config: LoggerConfig): Logger {
  return pino(createLoggerOptions(config));
}

export type { Logger, LoggerOptions };
