import { describe, expect, it } from 'vitest';
import {
  findWorkspaceRoot,
  resolveRepoPath,
  resolveUserPath,
  type PathContext,
} from './cli-paths.js';

const context = (overrides: Partial<PathContext> = {}): PathContext => ({
  env: {},
  cwd: '/repo/packages/catalog',
  moduleDir: '/repo/packages/catalog/src',
  exists: (path) => path === '/repo/pnpm-workspace.yaml',
  ...overrides,
});

describe('CLI path resolution', () => {
  it('resolves typed relative paths against INIT_CWD, not the package dir', () => {
    expect(
      resolveUserPath('data/x.json', context({ env: { INIT_CWD: '/repo' } })),
    ).toBe('/repo/data/x.json');
  });

  it('falls back to cwd without INIT_CWD and keeps absolute paths', () => {
    expect(resolveUserPath('x.json', context())).toBe(
      '/repo/packages/catalog/x.json',
    );
    expect(resolveUserPath('/abs/x.json', context())).toBe('/abs/x.json');
  });

  it('resolves repository defaults against the workspace root from any directory', () => {
    for (const initCwd of ['/repo', '/repo/packages/catalog', '/repo/data']) {
      expect(
        resolveRepoPath(
          'data/catalog/brands.json',
          context({ env: { INIT_CWD: initCwd } }),
        ),
      ).toBe('/repo/data/catalog/brands.json');
    }
  });

  it('finds the workspace root or reports none', () => {
    expect(
      findWorkspaceRoot('/repo/packages/catalog/src', context().exists),
    ).toBe('/repo');
    expect(findWorkspaceRoot('/other/dir', () => false)).toBeNull();
  });
});
