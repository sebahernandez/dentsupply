import { defineConfig, devices } from '@playwright/test';

// The suite runs against the REAL stack: the built NestJS API, the built web
// app (which proxies /api/* to the API), the docker-compose Postgres and
// Mailpit (SMTP sink with an HTTP API used to read emails). Start the
// infrastructure first with `docker compose up -d --wait`.
const webPort = 3100;
const apiPort = 3101;
const webOrigin = `http://localhost:${webPort}`;
const apiOrigin = `http://localhost:${apiPort}`;

// A dedicated database: the API e2e suite truncates the shared `dentsupply`
// one, and Turborepo may run both suites at the same time.
const databaseUrl =
  process.env.E2E_DATABASE_URL ??
  'postgresql://dentsupply:dentsupply@localhost:5432/dentsupply_web_e2e';

export default defineConfig({
  testDir: './e2e',
  // Seeds the fictitious catalog (after the webServer entries are ready).
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // A test that only passes on retry is a defect: retries exist to collect a
  // trace, not to hide flakiness, so CI fails when any test is flaky.
  failOnFlakyTests: !!process.env.CI,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? 'github' : 'list',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: webOrigin,
    trace: 'on-first-retry',
    locale: 'es-CL',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      // Applies migrations to the e2e database (creating it if needed), then
      // serves the production API build.
      command: 'pnpm --filter @dentsupply/db db:deploy && node dist/main.js',
      cwd: '../api',
      url: `${apiOrigin}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NODE_ENV: 'test',
        PORT: String(apiPort),
        DATABASE_URL: databaseUrl,
        LOG_LEVEL: 'warn',
        // Test-only value: never reuse it anywhere else.
        BETTER_AUTH_SECRET:
          'playwright-e2e-secret-do-not-use-elsewhere-0123456789',
        BETTER_AUTH_URL: apiOrigin,
        WEB_ORIGIN: webOrigin,
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: '1025',
        MAIL_FROM: 'DentSupply <no-reply@dentsupply.test>',
        // Search (HU-001): test-only secrets, required by the API in every env.
        VISITOR_COOKIE_SECRET: 'playwright-visitor-cookie-secret-0000000',
        IP_HASH_SECRET: 'playwright-ip-hash-secret-test-only-0000',
        // Test-only AES-256 key for stored credentials (HU-031).
        CREDENTIALS_ENCRYPTION_KEY:
          'ZGVudHN1cHBseS1lMmUtdGVzdC1vbmx5LWtleS0wMTI=',
        // Private list storage (HU-016): the compose RustFS (`docker compose up
        // -d rustfs`). The defaults are the compose development credentials;
        // override them with the same S3_* variables the compose file reads.
        // The dedicated bucket is created at startup (test env only).
        S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:9000',
        S3_BUCKET: process.env.S3_BUCKET ?? 'dentsupply-e2e',
        S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? 'dentsupply',
        S3_SECRET_ACCESS_KEY:
          process.env.S3_SECRET_ACCESS_KEY ?? 'dentsupply-secret',
        S3_FORCE_PATH_STYLE: 'true',
        S3_AUTO_CREATE_BUCKET: 'true',
        // Google is intentionally not configured in this suite.
        GOOGLE_CLIENT_ID: '',
        GOOGLE_CLIENT_SECRET: '',
      },
    },
    {
      // Serves the production web build; `pnpm build` runs first (turbo).
      command: `pnpm exec next start --port ${webPort}`,
      url: webOrigin,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { API_URL: apiOrigin },
    },
  ],
});
