import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type {
  ClassifiedFailure,
  ExecutionOutcome,
  SyncRunSummary,
} from '@dentsupply/catalog';
import { SyncRetryError, SyncStopError } from './sync-queue.js';
import {
  InvalidImportPathError,
  handleCatalogMatchJob,
  handleCatalogSyncJob,
  resolveImportFile,
} from './catalog-sync-job.js';

const SOURCE = '3f1c1f3e-8c4e-4d5b-9d0e-0a1b2c3d4e5f';

const counts = {
  itemsSeen: 0,
  created: 0,
  updated: 0,
  unchanged: 0,
  invalid: 0,
  versions: 0,
  missing: 0,
};

const failure = (kind: ClassifiedFailure['kind'], code = 'HTTP_503') =>
  ({
    code,
    kind,
    reason: kind === 'PERMANENT' ? 'AUTH_REJECTED' : null,
    retryAfterMs: null,
    httpStatus: null,
  }) satisfies ClassifiedFailure;

const summary = (status: SyncRunSummary['status']): SyncRunSummary => ({
  runId: 'r1',
  sourceId: SOURCE,
  status,
  complete: status === 'COMPLETED',
  counts,
  errorCode: status === 'FAILED' ? 'FeedError' : null,
  attempt: 1,
  durationMs: 0,
  errors: 0,
  errorCodes: {},
  failure: null,
});

const completed = (status: 'COMPLETED' | 'PARTIAL' = 'COMPLETED') =>
  ({ status, summary: summary(status) }) satisfies ExecutionOutcome;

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
    const execute = vi.fn().mockResolvedValue(completed());
    const result = await handleCatalogSyncJob(
      { sourceId: SOURCE, file: 'items.json' },
      { importDir: '/data/imports', execute },
    );
    expect(result.status).toBe('COMPLETED');
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceId: SOURCE,
        feed: expect.anything(),
        attempt: 1,
        maxAttempts: 5,
      }),
    );
  });

  it('una corrida parcial no es un error del job', async () => {
    const execute = vi.fn().mockResolvedValue(completed('PARTIAL'));
    await expect(
      handleCatalogSyncJob(
        { sourceId: SOURCE, file: 'items.json' },
        { importDir: '/d', execute },
      ),
    ).resolves.toMatchObject({ status: 'PARTIAL' });
  });

  it('pasa el número de intento del job al ejecutor', async () => {
    const execute = vi.fn().mockResolvedValue(completed());
    await handleCatalogSyncJob(
      { sourceId: SOURCE, file: 'items.json' },
      { importDir: '/d', execute },
      { attempt: 3, maxAttempts: 5 },
    );
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ attempt: 3, maxAttempts: 5 }),
    );
  });

  it('un error transitorio con intentos pendientes hace que la cola reintente', async () => {
    const execute = vi.fn().mockResolvedValue({
      status: 'RETRY',
      summary: summary('FAILED'),
      failure: failure('TRANSIENT'),
    } satisfies ExecutionOutcome);
    await expect(
      handleCatalogSyncJob(
        { sourceId: SOURCE, file: 'items.json' },
        { importDir: '/d', execute },
      ),
    ).rejects.toBeInstanceOf(SyncRetryError);
  });

  it('un error permanente o agotado no se reintenta', async () => {
    const execute = vi.fn().mockResolvedValue({
      status: 'FAILED',
      summary: summary('FAILED'),
      failure: failure('PERMANENT', 'HTTP_401'),
      exhausted: false,
      sourceStatus: 'REVOKED',
    } satisfies ExecutionOutcome);
    await expect(
      handleCatalogSyncJob(
        { sourceId: SOURCE, file: 'items.json' },
        { importDir: '/d', execute },
      ),
    ).rejects.toBeInstanceOf(SyncStopError);
  });

  it('una sincronización omitida no es un error del job ni ejecuta el matching', async () => {
    const execute = vi.fn().mockResolvedValue({
      status: 'SKIPPED',
      sourceId: SOURCE,
      reason: 'SOURCE_PAUSED',
    } satisfies ExecutionOutcome);
    const runMatch = vi.fn();
    await expect(
      handleCatalogSyncJob(
        { sourceId: SOURCE, file: 'items.json' },
        { importDir: '/d', execute, runMatch },
      ),
    ).resolves.toMatchObject({ status: 'SKIPPED', reason: 'SOURCE_PAUSED' });
    expect(runMatch).not.toHaveBeenCalled();
  });

  it.each([
    [{}],
    [{ sourceId: 'no-es-uuid', file: 'a.json' }],
    [{ sourceId: SOURCE }],
    [{ sourceId: SOURCE, file: '' }],
    [null],
  ])('rechaza un payload inválido %j sin ejecutar nada', async (payload) => {
    const execute = vi.fn();
    await expect(
      handleCatalogSyncJob(payload, { importDir: '/d', execute }),
    ).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });

  it('rechaza una ruta fuera del directorio sin ejecutar nada', async () => {
    const execute = vi.fn();
    await expect(
      handleCatalogSyncJob(
        { sourceId: SOURCE, file: '../../etc/passwd' },
        { importDir: '/d', execute },
      ),
    ).rejects.toThrow(InvalidImportPathError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('handleCatalogSyncJob y el matching', () => {
  it('tras una sincronización exitosa clasifica las publicaciones de esa fuente', async () => {
    const execute = vi.fn().mockResolvedValue(completed());
    const runMatch = vi.fn().mockResolvedValue({});
    await handleCatalogSyncJob(
      { sourceId: SOURCE, file: 'items.json' },
      { importDir: '/d', execute, runMatch },
    );
    expect(runMatch).toHaveBeenCalledWith(SOURCE);
  });

  it('también tras una corrida parcial', async () => {
    const execute = vi.fn().mockResolvedValue(completed('PARTIAL'));
    const runMatch = vi.fn().mockResolvedValue({});
    await handleCatalogSyncJob(
      { sourceId: SOURCE, file: 'items.json' },
      { importDir: '/d', execute, runMatch },
    );
    expect(runMatch).toHaveBeenCalledOnce();
  });

  it('una sincronización fallida no ejecuta el matching', async () => {
    const execute = vi.fn().mockResolvedValue({
      status: 'RETRY',
      summary: summary('FAILED'),
      failure: failure('TRANSIENT'),
    } satisfies ExecutionOutcome);
    const runMatch = vi.fn();
    await expect(
      handleCatalogSyncJob(
        { sourceId: SOURCE, file: 'items.json' },
        { importDir: '/d', execute, runMatch },
      ),
    ).rejects.toThrow();
    expect(runMatch).not.toHaveBeenCalled();
  });

  it('un fallo del matching hace fallar el job para que se reintente', async () => {
    const execute = vi.fn().mockResolvedValue(completed());
    const runMatch = vi.fn().mockRejectedValue(new Error('db down'));
    await expect(
      handleCatalogSyncJob(
        { sourceId: SOURCE, file: 'items.json' },
        { importDir: '/d', execute, runMatch },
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

describe('handleCatalogSyncJob (reconciliación sin archivo)', () => {
  const REQUEST_ID = '8c5a1d2e-0f4b-4c6d-9a7e-1b2c3d4e5f60';

  it('sin conector la reconciliación se informa como omitida y no toca nada', async () => {
    const execute = vi.fn().mockResolvedValue({
      status: 'SKIPPED',
      sourceId: SOURCE,
      reason: 'NO_CONNECTOR',
    } satisfies ExecutionOutcome);
    const result = await handleCatalogSyncJob(
      {
        sourceId: SOURCE,
        reason: 'SUBSCRIPTION_REACTIVATED',
        requestId: REQUEST_ID,
      },
      { importDir: '/data/imports', execute },
    );
    expect(result).toEqual({
      status: 'SKIPPED',
      sourceId: SOURCE,
      reason: 'NO_CONNECTOR',
    });
    expect(execute.mock.calls[0]?.[0]).not.toHaveProperty('feed');
  });

  it('con conector la ejecuta y luego clasifica la fuente', async () => {
    const execute = vi.fn().mockResolvedValue(completed());
    const runMatch = vi.fn().mockResolvedValue(undefined);
    const result = await handleCatalogSyncJob(
      { sourceId: SOURCE, reason: 'SUBSCRIPTION_REACTIVATED' },
      { importDir: '/data/imports', execute, runMatch },
    );
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: SOURCE }),
    );
    expect(runMatch).toHaveBeenCalledWith(SOURCE);
    expect(result).toMatchObject({ status: 'COMPLETED' });
  });

  it('la solicitud incremental horaria corre como lectura INCREMENTAL', async () => {
    const execute = vi.fn().mockResolvedValue(completed());
    await handleCatalogSyncJob(
      { sourceId: SOURCE, reason: 'SCHEDULED_INCREMENTAL' },
      { importDir: '/data/imports', execute },
    );
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: SOURCE, scope: 'INCREMENTAL' }),
    );
  });

  it('cualquier otra razón corre como reconciliación completa', async () => {
    const execute = vi.fn().mockResolvedValue(completed());
    await handleCatalogSyncJob(
      { sourceId: SOURCE, reason: 'SCHEDULED_RECONCILIATION' },
      { importDir: '/data/imports', execute },
    );
    expect(execute.mock.calls[0]?.[0]).not.toHaveProperty('scope');
  });

  it('rechaza una carga sin fuente válida', async () => {
    await expect(
      handleCatalogSyncJob(
        { sourceId: 'no-es-uuid', reason: 'x' },
        { importDir: '/data/imports', execute: vi.fn() },
      ),
    ).rejects.toThrow();
  });
});
