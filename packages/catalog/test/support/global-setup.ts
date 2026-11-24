import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CATALOG_E2E_DATABASE_URL } from './database-url.js';

/** Creates (if needed) and migrates the dedicated catalog e2e database. */
export default function setup(): void {
  execFileSync('pnpm', ['--filter', '@dentsupply/db', 'db:deploy'], {
    cwd: fileURLToPath(new URL('../../../..', import.meta.url)),
    env: { ...process.env, DATABASE_URL: CATALOG_E2E_DATABASE_URL },
    stdio: 'pipe',
  });
}
