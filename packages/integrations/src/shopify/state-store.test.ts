import { describe, expect, it } from 'vitest';
import { OAUTH_STATE_TTL_MS } from './constants.js';
import {
  ShopifyStateStore,
  bindingOf,
  hashState,
  type NewStateRecord,
  type StateRecord,
  type StateRepository,
} from './state-store.js';

class MemoryRepository implements StateRepository {
  readonly rows = new Map<string, StateRecord & NewStateRecord>();
  private seq = 0;
  async insert(record: NewStateRecord) {
    this.seq += 1;
    this.rows.set(record.stateHash, {
      ...record,
      id: `id-${this.seq}`,
      consumedAt: null,
    });
  }
  async find(stateHash: string) {
    return this.rows.get(stateHash) ?? null;
  }
  async consume(id: string, b: { bindingHash: string; now: Date }) {
    const row = [...this.rows.values()].find((r) => r.id === id);
    if (
      !row ||
      row.consumedAt !== null ||
      row.expiresAt.getTime() <= b.now.getTime() ||
      row.bindingHash !== b.bindingHash
    ) {
      return false;
    }
    row.consumedAt = b.now;
    return true;
  }
  async purgeExpired(before: Date) {
    for (const [hash, row] of this.rows) {
      if (row.expiresAt < before) this.rows.delete(hash);
    }
  }
}

const binding = {
  supplierId: 'supplier-1',
  userId: 'user-1',
  sessionId: 'session-1',
  shop: 'tienda.myshopify.com',
};

function setup() {
  let now = new Date('2026-11-24T12:00:00Z');
  const repository = new MemoryRepository();
  const store = new ShopifyStateStore(repository, () => now);
  return {
    repository,
    store,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

describe('ShopifyStateStore', () => {
  it('emite valores aleatorios de 256 bits y guarda solo su hash', async () => {
    const { store, repository } = setup();
    const a = await store.issue(binding);
    const b = await store.issue(binding);
    expect(a.state).not.toBe(b.state);
    expect(Buffer.from(a.state, 'base64url').length).toBe(32);
    const stored = JSON.stringify([...repository.rows.values()]);
    expect(stored).not.toContain(a.state);
    expect(repository.rows.has(hashState(a.state))).toBe(true);
    // Ni el usuario ni la sesión se guardan junto al proveedor: solo un hash.
    expect(stored).not.toContain('user-1');
    expect(stored).not.toContain('session-1');
    expect([...repository.rows.values()][0]?.bindingHash).toBe(
      bindingOf('user-1', 'session-1'),
    );
  });

  it('se puede usar una sola vez', async () => {
    const { store } = setup();
    const { state } = await store.issue(binding);
    const first = await store.consume(state, binding);
    expect(first).toMatchObject({
      ok: true,
      state: { shop: binding.shop, supplierId: 'supplier-1' },
    });
    expect(await store.consume(state, binding)).toEqual({ ok: false });
  });

  it('vence a los 10 minutos', async () => {
    const { store, advance } = setup();
    const { state, expiresAt } = await store.issue(binding);
    expect(
      expiresAt.getTime() - new Date('2026-11-24T12:00:00Z').getTime(),
    ).toBe(OAUTH_STATE_TTL_MS);
    advance(OAUTH_STATE_TTL_MS);
    expect(await store.consume(state, binding)).toEqual({ ok: false });
  });

  it('está ligado al usuario y a la sesión, y un intento ajeno no lo gasta', async () => {
    const { store } = setup();
    const { state } = await store.issue(binding);
    expect(
      await store.consume(state, { userId: 'user-2', sessionId: 'session-1' }),
    ).toEqual({ ok: false });
    expect(
      await store.consume(state, { userId: 'user-1', sessionId: 'session-2' }),
    ).toEqual({ ok: false });
    expect((await store.consume(state, binding)).ok).toBe(true);
  });

  it.each([undefined, null, '', 42, ['a'], 'x'.repeat(201), 'inventado'])(
    'rechaza un valor inválido o desconocido: %j',
    async (value) => {
      const { store } = setup();
      await store.issue(binding);
      expect(await store.consume(value, binding)).toEqual({ ok: false });
    },
  );

  it('elimina los estados vencidos hace más de un día', async () => {
    const { store, repository, advance } = setup();
    await store.issue(binding);
    advance(25 * 3_600_000);
    await store.issue(binding);
    expect(repository.rows.size).toBe(1);
  });
});
