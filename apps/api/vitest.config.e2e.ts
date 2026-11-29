import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Suites share one Postgres database and truncate it between tests.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      // Default to the docker-compose Postgres; CI/shell values win.
      DATABASE_URL:
        process.env.DATABASE_URL ??
        'postgresql://dentsupply:dentsupply@localhost:5432/dentsupply',
      LOG_LEVEL: process.env.LOG_LEVEL ?? 'silent',
      // Identity configuration for tests (fake mailer, no Google by default).
      BETTER_AUTH_SECRET: 'e2e-test-secret-do-not-use-anywhere-else-0000',
      BETTER_AUTH_URL: 'http://localhost:3001',
      WEB_ORIGIN: 'http://localhost:3000',
      MAIL_FROM: 'DentSupply <no-reply@dentsupply.test>',
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      // Search (HU-001): test-only secrets, required by the app in every env.
      VISITOR_COOKIE_SECRET: 'e2e-visitor-cookie-secret-test-only-00',
      IP_HASH_SECRET: 'e2e-ip-hash-secret-test-only-0000000',
      // Credentials at rest (HU-031): test-only AES-256 key (32 bytes, base64).
      CREDENTIALS_ENCRYPTION_KEY:
        'ZGVudHN1cHBseS1lMmUtdGVzdC1vbmx5LWtleS0wMTI=',
      // Private list storage (HU-016): the suites replace it with an in-memory
      // fake; these values only let the real module be constructed (no
      // connection is made, the bucket is never created automatically).
      S3_ENDPOINT: 'http://localhost:9000',
      S3_BUCKET: 'dentsupply-e2e',
      S3_ACCESS_KEY_ID: 'e2e-access-key',
      S3_SECRET_ACCESS_KEY: 'e2e-secret-key',
      S3_FORCE_PATH_STYLE: 'true',
    },
  },
});
