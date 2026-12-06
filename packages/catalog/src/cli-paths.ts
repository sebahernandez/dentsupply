import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface PathContext {
  env: { INIT_CWD?: string | undefined };
  cwd: string;
  /** Directory the CLI source lives in; used to locate the workspace root. */
  moduleDir: string;
  exists: (path: string) => boolean;
}

const defaultContext = (): PathContext => ({
  env: process.env,
  cwd: process.cwd(),
  moduleDir: dirname(fileURLToPath(import.meta.url)),
  exists: existsSync,
});

/** Walks up from `start` to the directory holding pnpm-workspace.yaml. */
export function findWorkspaceRoot(
  start: string,
  exists: (path: string) => boolean,
): string | null {
  let dir = resolve(start);
  for (;;) {
    if (exists(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * A path the user typed (`--file`, `--out`, `--map`): relative paths resolve
 * against the directory the user ran pnpm from. pnpm exposes it as INIT_CWD;
 * it runs scripts from the package directory, so process.cwd() is wrong.
 */
export function resolveUserPath(
  path: string,
  context: PathContext = defaultContext(),
): string {
  if (isAbsolute(path)) return path;
  return resolve(context.env.INIT_CWD ?? context.cwd, path);
}

/**
 * A default path that lives in the repository (`data/catalog/brands.json`):
 * resolved against the workspace root, so it works from any directory.
 */
export function resolveRepoPath(
  path: string,
  context: PathContext = defaultContext(),
): string {
  if (isAbsolute(path)) return path;
  const root =
    findWorkspaceRoot(context.moduleDir, context.exists) ??
    context.env.INIT_CWD ??
    context.cwd;
  return resolve(root, path);
}
