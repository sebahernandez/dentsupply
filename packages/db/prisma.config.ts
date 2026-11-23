import { defineConfig } from 'prisma/config';

// Prisma 7 no longer loads .env files; load the repo-level one when present.
// Variables already set in the environment (CI, shells) always win.
try {
  process.loadEnvFile(new URL('../../.env', import.meta.url));
} catch {
  // No .env file: rely on the process environment.
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    // `prisma generate` does not connect, so a missing URL must not break it.
    url: process.env.DATABASE_URL ?? '',
  },
});
