import { describe, expect, it } from 'vitest';
import {
  WooCommerceConnectionStore,
  hashConnectionToken,
  type ConnectionRecord,
  type ConnectionRepository,
  type NewConnectionRecord,
} from './connection-store.js';

class MemoryRepository implements ConnectionRepository {
  readonly rows = new Map<string, ConnectionRecord & { tokenHash: string }>();
  private seq = 0;
  insert(record: NewConnectionRecord): Promise<void> {
    this.seq += 1;
    this.rows.set(record.tokenHash, {
      ...record,
      id: `c${this.seq}`,
      usedAt: null,
      outcome: null,
      sourceId: null,
    });
    return Promise.resolve();
  }
  find(tokenHash: string): Promise<ConnectionRecord | null> {
    return Promise.resolve(this.rows.get(tokenHash) ?? null);
  }
  claim(id: string, now: Date): Promise<boolean> {
    const row = [...this.rows.values()].find((r) => r.id === id);
    if (!row || row.usedAt || row.expiresAt <= now)
      return Promise.resolve(false);
    row.usedAt = now;
    return Promise.resolve(true);
  }
  finish(id: string, result: { outcome: string }): Promise<void> {
    const row = [...this.rows.values()].find((r) => r.id === id);
    if (row) row.outcome = result.outcome;
    return Promise.resolve();
  }
  purgeExpired(before: Date): Promise<void> {
    for (const [hash, row] of this.rows) {
      if (row.expiresAt < before) this.rows.delete(hash);
    }
    return Promise.resolve();
  }
}

const binding = {
  supplierId: 'sup-1',
  userId: 'user-1',
  sessionId: 'sess-1',
  storeOrigin: 'https://tienda.cl',
};

function setup() {
  const repository = new MemoryRepository();
  let now = new Date('2026-11-25T10:00:00Z');
  const store = new WooCommerceConnectionStore(repository, () => now);
  return {
    repository,
    store,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

describe('WooCommerceConnectionStore', () => {
  it('emite 256 bits aleatorios en hexadecimal y guarda solo su hash', async () => {
    const { store, repository } = setup();
    const { token } = await store.issue(binding);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect([...repository.rows.keys()]).toEqual([hashConnectionToken(token)]);
    expect(JSON.stringify([...repository.rows.values()])).not.toContain(token);
    const other = await store.issue(binding);
    expect(other.token).not.toBe(token);
  });

  it('el token vence a los 15 minutos', async () => {
    const { store, advance } = setup();
    const { token, expiresAt } = await store.issue(binding);
    expect(
      expiresAt.getTime() - new Date('2026-11-25T10:00:00Z').getTime(),
    ).toBe(15 * 60_000);
    advance(15 * 60_000 - 1);
    expect((await store.check(token)).ok).toBe(true);
    advance(1);
    expect(await store.check(token)).toEqual({
      ok: false,
      code: 'TOKEN_EXPIRED',
    });
  });

  it('es de un solo uso: solo un llamador lo quema, aun en paralelo', async () => {
    const { store } = setup();
    const { token } = await store.issue(binding);
    const checked = await store.check(token);
    if (!checked.ok) throw new Error('expected a valid token');
    const results = await Promise.all(
      Array.from({ length: 8 }, () => store.claim(checked.record)),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await store.check(token)).toEqual({
      ok: false,
      code: 'TOKEN_USED',
    });
  });

  it('un vencido no se puede quemar', async () => {
    const { store, advance } = setup();
    const { token } = await store.issue(binding);
    const checked = await store.check(token);
    if (!checked.ok) throw new Error('expected a valid token');
    advance(16 * 60_000);
    expect(await store.claim(checked.record)).toBe(false);
  });

  it.each([
    [undefined],
    [null],
    [42],
    [''],
    ['inventado'],
    ['A'.repeat(64)],
    ['0'.repeat(63)],
    ['0'.repeat(65)],
    ['0'.repeat(64)],
  ])('el valor %j no existe', async (value) => {
    const { store } = setup();
    expect(await store.check(value)).toEqual({
      ok: false,
      code: 'UNKNOWN_TOKEN',
    });
  });

  it('solo el usuario y la sesión que inició el flujo recuperan la conexión', async () => {
    const { store } = setup();
    const { token } = await store.issue(binding);
    const own = { userId: 'user-1', sessionId: 'sess-1' };
    expect((await store.forBrowser(token, own))?.supplierId).toBe('sup-1');
    expect(
      await store.forBrowser(token, { userId: 'user-1', sessionId: 'sess-2' }),
    ).toBeNull();
    expect(
      await store.forBrowser(token, { userId: 'user-2', sessionId: 'sess-1' }),
    ).toBeNull();
    expect(await store.forBrowser('x', own)).toBeNull();
  });

  it('descarta las filas vencidas hace más de un día', async () => {
    const { store, repository, advance } = setup();
    await store.issue(binding);
    expect(repository.rows.size).toBe(1);
    advance(25 * 3_600_000);
    await store.issue(binding);
    expect(repository.rows.size).toBe(1);
  });
});
