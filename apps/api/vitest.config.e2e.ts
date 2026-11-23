import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    env: {
      // Default to the docker-compose Postgres; CI/shell values win.
      DATABASE_URL:
        process.env.DATABASE_URL ??
        'postgresql://dentsupply:dentsupply@localhost:5432/dentsupply',
      LOG_LEVEL: process.env.LOG_LEVEL ?? 'silent',
    },
  },
});
