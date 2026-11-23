// Load the repo-level .env when present; real environment variables win.
// Imported first by main.ts so it runs before any module reads process.env.
try {
  process.loadEnvFile(new URL('../../../.env', import.meta.url));
} catch {
  // No .env file: rely on the process environment.
}
