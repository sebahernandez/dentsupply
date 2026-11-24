import { Writable } from 'node:stream';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import { SearchRepository } from '../../src/search/infrastructure/search-repository.js';
import {
  anonSearch,
  freshIp,
  seedWorld,
  visitorCookieOf,
  type SearchWorld,
} from './support.js';

/** Collects everything the request logger writes. */
class CaptureStream extends Writable {
  readonly chunks: string[] = [];
  override _write(
    chunk: Buffer | string,
    _enc: BufferEncoding,
    done: () => void,
  ) {
    this.chunks.push(chunk.toString());
    done();
  }
  get text(): string {
    return this.chunks.join('');
  }
  get lines(): Record<string, unknown>[] {
    return this.text
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  }
}

describe('HU-006 Errores y trazabilidad', () => {
  let t: TestApp;
  let world: SearchWorld;
  let actor: Actor;
  const logs = new CaptureStream();

  beforeAll(async () => {
    t = await createTestApp({}, { logStream: logs });
    await resetDatabase(t.prisma);
    world = await seedWorld(t);
    actor = await signedInUser(t);
  });
  afterAll(async () => {
    await t.close();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await t.prisma.syncRun.deleteMany({ where: { errorCode: 'TEST' } });
    logs.chunks.length = 0;
  });

  const failingRun = (
    sourceId: string,
    status: 'FAILED' | 'PARTIAL' = 'FAILED',
  ) =>
    t.prisma.syncRun.create({
      data: {
        sourceId,
        status,
        startedAt: new Date(Date.now() + 60_000),
        finishedAt: new Date(Date.now() + 61_000),
        errorCode: 'TEST',
      },
    });
  const search = (body: object) => actor.req('post', '/search', body);

  it('Fuentes con sincronización fallida', async () => {
    const verifiedBefore = (
      await t.prisma.offer.findFirstOrThrow({
        where: { publication: { sourceId: world.external.sourceId } },
      })
    ).verifiedAt;
    await failingRun(world.external.sourceId);
    const res = await search({ query: 'resina' });
    expect(res.status).toBe(200);
    expect(res.body.coverage).toBe('partial');
    expect(res.body.partialSources).toEqual([
      { name: 'Fuente Externa', supplierName: 'Proveedor Fuente Externa' },
    ]);
    const offers = res.body.results.flatMap(
      (r: { offers: unknown[] }) => r.offers,
    ) as {
      sourceName: string;
      stale: boolean;
      verifiedAt: string;
    }[];
    const external = offers.filter((o) => o.sourceName === 'Fuente Externa');
    expect(external.length).toBeGreaterThan(0);
    // Marked stale, showing the date of the last SUCCESSFUL verification.
    expect(external.every((o) => o.stale)).toBe(true);
    expect(
      external.every((o) => verifiedBefore.toISOString() >= o.verifiedAt),
    ).toBe(true);
    expect(
      offers
        .filter((o) => o.sourceName === 'Fuente Asociada')
        .every((o) => !o.stale),
    ).toBe(true);
  });

  it('Una sincronización parcial también avisa; un resultado sin esa fuente no', async () => {
    await failingRun(world.external.sourceId, 'PARTIAL');
    const involved = await search({ query: 'resina' });
    expect(involved.body.coverage).toBe('partial');
    // Anesthesia is offered by the healthy source only: nothing to warn about.
    const uninvolved = await search({ query: 'anestesia' });
    expect(uninvolved.body.coverage).toBe('complete');
    expect(uninvolved.body.partialSources).toEqual([]);
  });

  it('Sin fallas la cobertura es completa', async () => {
    const res = await search({ query: 'resina' });
    expect(res.body).toMatchObject({
      coverage: 'complete',
      partialSources: [],
    });
  });

  it('Falla de la búsqueda', async () => {
    vi.spyOn(
      t.app.get(SearchRepository),
      'findCandidates',
    ).mockRejectedValueOnce(new Error('connection terminated unexpectedly'));
    const res = await search({ query: 'resina' });
    // An error, never an empty result.
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({
      statusCode: 503,
      code: 'SEARCH_FAILED',
      retryable: true,
    });
    expect(res.body.results).toBeUndefined();
    expect(res.body.total).toBeUndefined();
    // Retrying works and nothing was left behind.
    expect((await search({ query: 'resina' })).status).toBe(200);
  });

  it('Falla distinta de sin resultados', async () => {
    const empty = await search({ query: 'zzzqxwv' });
    expect(empty.status).toBe(200);
    expect(empty.body).toMatchObject({ total: 0, results: [] });
    expect(empty.body.code).toBeUndefined();
    vi.spyOn(
      t.app.get(SearchRepository),
      'findCandidates',
    ).mockRejectedValueOnce(new Error('x'));
    const failed = await search({ query: 'zzzqxwv' });
    expect(failed.status).not.toBe(empty.status);
    expect(failed.body.code).toBe('SEARCH_FAILED');
  });

  it('Código de referencia', async () => {
    vi.spyOn(t.app.get(SearchRepository), 'findCandidates').mockRejectedValue(
      new Error('SELECT * FROM secret_table WHERE token = abc123'),
    );
    const generated = await search({ query: 'resina' });
    const header = generated.headers['x-request-id'] as string;
    expect(header).toBeTruthy();
    expect(generated.body.requestId).toBe(header);
    // An upstream id is reused as the reference.
    const upstream = await actor
      .req('post', '/search', { query: 'resina' })
      .set('x-request-id', 'proxy-ref-0001');
    expect(upstream.body.requestId).toBe('proxy-ref-0001');
    expect(upstream.headers['x-request-id']).toBe('proxy-ref-0001');
    // No technical detail.
    const text = JSON.stringify(upstream.body);
    for (const detail of [
      'SELECT',
      'secret_table',
      'abc123',
      'Error',
      'stack',
      'prisma',
    ]) {
      expect(text).not.toContain(detail);
    }
    // The same reference reaches the logs.
    expect(logs.text).toContain('proxy-ref-0001');
  });

  it('Logs sin contenido de la búsqueda', async () => {
    // Real searches with distinctive text: with a result, with no result,
    // failed, filtered, invalid, anonymous, blocked, rerun from the history.
    const found = ['guantes nitrilo', 'algodon rollos', 'resina flow'];
    const empty = 'zxqv-consulta-vacia';
    const failed = 'zxqv-consulta-fallida';
    for (const query of found) {
      expect((await search({ query })).status).toBe(200);
    }
    expect(
      (await search({ query: empty, filters: { brand: 'zxqv-marca' } })).body
        .total,
    ).toBe(0);
    vi.spyOn(
      t.app.get(SearchRepository),
      'findCandidates',
    ).mockRejectedValueOnce(new Error(`could not run query "${failed}"`));
    expect((await search({ query: failed })).status).toBe(503);
    vi.restoreAllMocks();
    expect((await search({ query: '!' })).status).toBe(400);
    const history = await actor.req('get', '/search/history');
    expect(JSON.stringify(history.body)).toContain('guantes nitrilo');
    await actor.req(
      'post',
      `/search/history/${history.body.entries[0].id}/rerun`,
    );

    // Anonymous: two paid searches, then a blocked one (saved as pending).
    const ip = freshIp();
    let cookie = '';
    const anonymous = [
      'guantes',
      'carpules anestesia',
      'zxqv-consulta-bloqueada',
    ];
    for (const query of anonymous) {
      const res = await anonSearch(t, { query }, { ip, cookie });
      cookie = visitorCookieOf(res) ?? cookie;
    }
    expect(await t.prisma.pendingSearch.count()).toBe(1);

    const output = logs.text;
    expect(output.length).toBeGreaterThan(0);
    const texts = [...found, empty, failed, ...anonymous, 'zxqv-marca'];
    for (const text of texts) {
      for (const variant of [
        text,
        text.toUpperCase(),
        encodeURIComponent(text),
        Buffer.from(text).toString('base64'),
      ]) {
        expect(output, variant).not.toContain(variant);
      }
    }
    for (const word of ['nitrilo', 'rollos', 'guantes', 'carpules', 'zxqv']) {
      expect(output.toLowerCase(), word).not.toContain(word);
    }
    // ... while the search itself IS traced: id, duration, count and outcome.
    const searchLines = logs.lines.filter((line) => line.event === 'search');
    expect(searchLines.length).toBeGreaterThanOrEqual(8);
    expect(new Set(searchLines.map((line) => line.outcome))).toEqual(
      new Set(['results', 'no_results', 'error', 'blocked']),
    );
    for (const line of searchLines) {
      expect(typeof line.durationMs).toBe('number');
      expect(typeof line.resultCount).toBe('number');
      expect((line.req as { id?: string }).id).toBeTruthy();
    }
    expect(
      searchLines.find((l) => l.outcome === 'results')?.resultCount,
    ).toBeGreaterThan(0);
  });

  it('Los logs de la solicitud no registran la IP del cliente ni el cuerpo', async () => {
    await anonSearch(
      t,
      { query: 'resina zxqv-cuerpo' },
      { ip: '203.0.113.99' },
    );
    expect(logs.text).not.toContain('203.0.113.99');
    expect(logs.text).not.toContain('zxqv-cuerpo');
    expect(logs.text).not.toContain('remoteAddress');
    expect(
      logs.lines.some(
        (l) => (l.req as { url?: string } | undefined)?.url === '/search',
      ),
    ).toBe(true);
  });

  it('Sin datos inventados', async () => {
    // Offers with no price/stock, in an incomplete coverage situation.
    await failingRun(world.external.sourceId);
    const res = await search({ query: 'resina otra linea' });
    expect(res.body.coverage).toBe('partial');
    const offer = res.body.results
      .flatMap((r: { offers: Record<string, unknown>[] }) => r.offers)
      .find(
        (o: { title: string }) => o.title === 'Resina Otra Línea jeringa 4 g',
      );
    expect(offer).toMatchObject({
      price: null,
      pricePerUnit: null,
      stockReported: null,
      stockState: 'UNKNOWN',
      shipping: null,
      stale: true,
    });
  });
});
