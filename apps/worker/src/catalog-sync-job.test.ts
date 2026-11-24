import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { SyncRunSummary } from '@dentsupply/catalog';
import {
  InvalidImportPathError,
  handleCatalogMatchJob,
  handleCatalogSyncJob,
  resolveImportFile,
} from './catalog-sync-job.js';

const SOURCE = '3f1c1f3e-8c4e-4d5b-9d0e-0a1b2c3d4e5f';
const summary = (status: SyncRunSummary['status']): SyncRunSummary => ({
  runId: 'r1',
  sourceId: SOURCE,
  status,
  complete: status === 'COMPLETED',
  counts: {
    itemsSeen: 0,
    created: 0,
    updated: 0,
    unchanged: 0,
    invalid: 0,
    versions: 0,
    missing: 0,
  },
  errorCode: status === 'FAILED' ? 'FeedError' : null,
});

describe('resolveImportFile', () => {
  it('resuelve archivos dentro del directorio de importación', () => {
    expect(resolveImportFile('/data/imports', 'a.json')).toBe(
      resolve('/data/imports/a.json'),
    );
    expect(resolveImportFile('/data/imports', 'sub/a.json')).toBe(
      resolve('/data/imports/sub/a.json'),
    );
  });

  it.each([
    ['../secret.json'],
    ['sub/../../secret.json'],
    ['/etc/passwd'],
    ['a\0.json'],
    ['.'],
    ['..'],
  ])('rechaza %j', (file) => {
    expect(() => resolveImportFile('/data/imports', file)).toThrow(
      InvalidImportPathError,
    );
  });
});

describe('handleCatalogSyncJob', () => {
  it('ejecuta la sincronización de la fuente con el archivo indicado', async () => {
    const runSync = vi.fn().mockResolvedValue(summary('COMPLETED'));
    const result = await handleCatalogSyncJob(
      { sourceId: SOURCE, file: 'items.json' },
      { importDir: '/data/imports', runSync },
    );
    expect(result.status).toBe('COMPLETED');
    expect(runSync).toHaveBeenCalledWith(SOURCE, expect.anything());
  });

  it('una corrida parcial no es un error del job', async () => {
    const runSync = vi.fn().mockResolvedValue(summary('PARTIAL'));
    await expect(
      handleCatalogSyncJob(
        { sourceId: SOURCE, file: 'items.json' },
        { importDir: '/d', runSync },
      ),
    ).resolves.toMatchObject({ status: 'PARTIAL' });
  });

  it('una corrida fallida hace fallar el job para que se reintente', async () => {
    const runSync = vi.fn().mockResolvedValue(summary('FAILED'));
    await expect(
      handleCatalogSyncJob(
        { sourceId: SOURCE, file: 'items.json' },
        { importDir: '/d', runSync },
      ),
    ).rejects.toThrow(/failed: FeedError/);
  });

  it.each([
    [{}],
    [{ sourceId: 'no-es-uuid', file: 'a.json' }],
    [{ sourceId: SOURCE }],
    [{ sourceId: SOURCE, file: '' }],
    [null],
  ])('rechaza un payload inválido %j sin ejecutar nada', async (payload) => {
    const runSync = vi.fn();
    await expect(
      handleCatalogSyncJob(payload, { importDir: '/d', runSync }),
    ).rejects.toThrow();
    expect(runSync).not.toHaveBeenCalled();
  });

  it('rechaza una ruta fuera del directorio sin ejecutar nada', async () => {
    const runSync = vi.fn();
    await expect(
      handleCatalogSyncJob(
        { sourceId: SOURCE, file: '../../etc/passwd' },
        { importDir: '/d', runSync },
      ),
    ).rejects.toThrow(InvalidImportPathError);
    expect(runSync).not.toHaveBeenCalled();
  });
});

describe('handleCatalogSyncJob y el matching', () => {
  it('tras una sincronización exitosa clasifica las publicaciones de esa fuente', async () => {
    const runSync = vi.fn().mockResolvedValue(summary('COMPLETED'));
    const runMatch = vi.fn().mockResolvedValue({});
    await handleCatalogSyncJob(
      { sourceId: SOURCE, file: 'items.json' },
      { importDir: '/d', runSync, runMatch },
    );
    expect(runMatch).toHaveBeenCalledWith(SOURCE);
  });

  it('también tras una corrida parcial', async () => {
    const runSync = vi.fn().mockResolvedValue(summary('PARTIAL'));
    const runMatch = vi.fn().mockResolvedValue({});
    await handleCatalogSyncJob(
      { sourceId: SOURCE, file: 'items.json' },
      { importDir: '/d', runSync, runMatch },
    );
    expect(runMatch).toHaveBeenCalledOnce();
  });

  it('una sincronización fallida no ejecuta el matching', async () => {
    const runSync = vi.fn().mockResolvedValue(summary('FAILED'));
    const runMatch = vi.fn();
    await expect(
      handleCatalogSyncJob(
        { sourceId: SOURCE, file: 'items.json' },
        { importDir: '/d', runSync, runMatch },
      ),
    ).rejects.toThrow();
    expect(runMatch).not.toHaveBeenCalled();
  });

  it('un fallo del matching hace fallar el job para que se reintente', async () => {
    const runSync = vi.fn().mockResolvedValue(summary('COMPLETED'));
    const runMatch = vi.fn().mockRejectedValue(new Error('db down'));
    await expect(
      handleCatalogSyncJob(
        { sourceId: SOURCE, file: 'items.json' },
        { importDir: '/d', runSync, runMatch },
      ),
    ).rejects.toThrow('db down');
  });
});

describe('handleCatalogMatchJob', () => {
  const result = {
    evaluated: 0,
    linked: 0,
    unchanged: 0,
    closed: 0,
    unclassified: 0,
    review: 0,
    skippedManual: 0,
  };

  it('sin fuente clasifica todo; con fuente solo esa fuente', async () => {
    const runMatch = vi.fn().mockResolvedValue(result);
    await handleCatalogMatchJob({}, { runMatch });
    await handleCatalogMatchJob(undefined, { runMatch });
    await handleCatalogMatchJob({ sourceId: SOURCE }, { runMatch });
    expect(runMatch.mock.calls).toEqual([[{}], [{}], [{ sourceId: SOURCE }]]);
  });

  it('rechaza un payload inválido sin ejecutar nada', async () => {
    const runMatch = vi.fn();
    await expect(
      handleCatalogMatchJob({ sourceId: 'no-es-uuid' }, { runMatch }),
    ).rejects.toThrow();
    expect(runMatch).not.toHaveBeenCalled();
  });
});
