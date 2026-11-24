import { defineConfig } from 'vitest/config';

// Integration suite against the docker-compose Postgres. It uses its own
// database (never `dentsupply`, which the API e2e suite truncates, nor the web
// e2e one); the global setup creates and migrates it.
export default defineConfig({
  test: {
    include: ['test/**/*.e2e-spec.ts'],
    globalSetup: ['./test/support/global-setup.ts'],
    // Suites share one database and truncate it between tests.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
