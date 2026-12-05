import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Every outbound call to a third party must go through @dentsupply/egress (the
// SSRF guard, timeouts, size limits and the honest User-Agent). This static
// test fails when production source reaches the network by any other road.

const root = fileURLToPath(new URL('../../../', import.meta.url));
const SKIPPED_DIRS = new Set([
  'node_modules',
  'dist',
  '.next',
  'generated',
  'coverage',
]);

/**
 * Justified exceptions (repo-relative, POSIX separators). The web app calls
 * its OWN API (a configured, fixed origin) from the browser/Next server: it is
 * not an outbound call to a third-party host.
 */
const ALLOWLIST = new Set([
  'apps/web/src/lib/api/client.ts',
  'apps/web/src/lib/proxy.ts',
]);

const RAW_NETWORK_PATTERNS: [string, RegExp][] = [
  ['global fetch()', /(?<![\w.$])fetch\s*\(/],
  [
    'undici import',
    /(?:from|import|require\()\s*\(?\s*['"](?:node:)?undici['"]/,
  ],
  [
    'http/https runtime import',
    /^\s*import\s+(?!type\b)[^;]*?from\s+['"](?:node:)?https?['"]/m,
  ],
  ['http/https require', /require\(\s*['"](?:node:)?https?['"]\s*\)/],
  [
    'http2/net/tls socket import',
    /^\s*import\s+(?!type\b)[^;]*?from\s+['"](?:node:)?(?:http2|tls|dgram)['"]/m,
  ],
  [
    'third-party HTTP client',
    /from\s+['"](?:axios|node-fetch|got|superagent|request|ky|cross-fetch)['"]/,
  ],
  ['XMLHttpRequest', /\bXMLHttpRequest\b/],
  ['net.connect/createConnection', /\bnet\.(?:connect|createConnection)\s*\(/],
];

const isTestFile = (path: string) =>
  /\.(?:test|spec|e2e-spec)\.tsx?$/.test(path) ||
  path.includes(`${sep}test${sep}`) ||
  path.includes(`${sep}testing${sep}`);

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIPPED_DIRS.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.(?:ts|tsx|mts|js|mjs)$/.test(name) && !isTestFile(path)) {
      out.push(path);
    }
  }
  return out;
}

function workspaceSources(): string[] {
  const files: string[] = [];
  for (const group of ['apps', 'packages']) {
    for (const entry of readdirSync(join(root, group))) {
      if (group === 'packages' && entry === 'egress') continue;
      const src = join(root, group, entry, 'src');
      try {
        if (statSync(src).isDirectory()) sourceFiles(src, files);
      } catch {
        // A workspace without a src folder has nothing to scan.
      }
    }
  }
  return files;
}

describe('egress guard: no raw outbound HTTP outside @dentsupply/egress', () => {
  it('scans a meaningful number of source files', () => {
    expect(workspaceSources().length).toBeGreaterThan(50);
  });

  it('flags raw network usage (the patterns detect what they should)', () => {
    const hits = (text: string) =>
      RAW_NETWORK_PATTERNS.filter(([, re]) => re.test(text)).map(([n]) => n);
    expect(hits("const r = await fetch('https://x.test');")).toContain(
      'global fetch()',
    );
    expect(hits("import { request } from 'undici';")).toContain(
      'undici import',
    );
    expect(hits("import https from 'node:https';")).toContain(
      'http/https runtime import',
    );
    expect(hits("import axios from 'axios';")).toContain(
      'third-party HTTP client',
    );
    expect(hits("import type { IncomingMessage } from 'node:http';")).toEqual(
      [],
    );
    expect(hits('this.manualSync.request({ sourceId })')).toEqual([]);
  });

  it('production source never uses fetch, undici, http(s) or axios directly', () => {
    const offenders: string[] = [];
    for (const file of workspaceSources()) {
      const rel = relative(root, file).split(sep).join('/');
      if (ALLOWLIST.has(rel)) continue;
      const text = readFileSync(file, 'utf8');
      for (const [name, re] of RAW_NETWORK_PATTERNS) {
        if (re.test(text)) offenders.push(`${rel}: ${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the allowlist only holds files that really need it', () => {
    for (const rel of ALLOWLIST) {
      const text = readFileSync(join(root, rel), 'utf8');
      expect(text).toMatch(/(?<![\w.$])fetch\s*\(/);
    }
  });

  it('no workspace other than the egress package depends on a raw HTTP client', () => {
    const offenders: string[] = [];
    for (const group of ['apps', 'packages']) {
      for (const entry of readdirSync(join(root, group))) {
        if (group === 'packages' && entry === 'egress') continue;
        let manifest: Record<string, Record<string, string>>;
        try {
          manifest = JSON.parse(
            readFileSync(join(root, group, entry, 'package.json'), 'utf8'),
          ) as Record<string, Record<string, string>>;
        } catch {
          continue;
        }
        for (const field of ['dependencies', 'devDependencies']) {
          for (const dep of Object.keys(manifest[field] ?? {})) {
            if (
              ['undici', 'axios', 'node-fetch', 'got', 'superagent'].includes(
                dep,
              )
            ) {
              offenders.push(`${group}/${entry}: ${dep}`);
            }
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
