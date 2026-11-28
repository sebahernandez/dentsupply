import { afterEach, describe, expect, it } from 'vitest';
import {
  BOT_PRODUCT_TOKEN,
  buildBotUserAgent,
  createEgressClient,
  createPinnedLookup,
  parseTestAllowHosts,
  type EgressClientConfig,
  type ResolvedAddress,
} from './client.js';
import { EgressError, type EgressErrorCode } from './errors.js';
import {
  startMockServer,
  testEnv,
  type MockServer,
} from './testing/mock-server.js';

const UA = 'DentSupplyBot/1.0 (+https://dentsupply.test/bot)';
const servers: MockServer[] = [];

async function server(
  handler: Parameters<typeof startMockServer>[0],
): Promise<MockServer> {
  const s = await startMockServer(handler);
  servers.push(s);
  return s;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.close()));
});

const neverResolver = (): Promise<ResolvedAddress[]> => {
  throw new Error('resolver must not be called');
};

function client(extra: Partial<EgressClientConfig> = {}) {
  return createEgressClient({
    userAgent: UA,
    env: { NODE_ENV: 'test' },
    resolver: neverResolver,
    ...extra,
  });
}

async function codeOf(promise: Promise<unknown>): Promise<EgressErrorCode> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(EgressError);
    return (err as EgressError).code;
  }
  throw new Error('expected EgressError, request succeeded');
}

describe('entorno de pruebas', () => {
  it('vitest ejecuta con NODE_ENV=test', () => {
    expect(process.env.NODE_ENV).toBe('test');
  });
});

describe('buildBotUserAgent', () => {
  it('construye el UA con la URL de /bot sin barra final', () => {
    expect(buildBotUserAgent('https://dentsupply.example/')).toBe(
      'DentSupplyBot/1.0 (+https://dentsupply.example/bot)',
    );
    expect(buildBotUserAgent('https://dentsupply.example')).toBe(
      'DentSupplyBot/1.0 (+https://dentsupply.example/bot)',
    );
    expect(BOT_PRODUCT_TOKEN).toBe('DentSupplyBot');
  });
});

describe('parseTestAllowHosts', () => {
  const list = '127.0.0.1:41234,localhost';

  it.each([
    'production',
    'development',
    undefined,
    'TEST',
    'Test',
    ' test',
    'test ',
    '',
  ])('ignora la allowlist cuando NODE_ENV es %j', (nodeEnv) => {
    expect(
      parseTestAllowHosts({ NODE_ENV: nodeEnv, EGRESS_TEST_ALLOW_HOSTS: list }),
    ).toEqual([]);
  });

  it('respeta la allowlist cuando NODE_ENV es exactamente test', () => {
    expect(
      parseTestAllowHosts({ NODE_ENV: 'test', EGRESS_TEST_ALLOW_HOSTS: list }),
    ).toEqual([
      { host: '127.0.0.1', port: 41234 },
      { host: 'localhost', port: null },
    ]);
  });

  it('devuelve vacio si la variable no existe o esta vacia', () => {
    expect(parseTestAllowHosts({ NODE_ENV: 'test' })).toEqual([]);
    expect(
      parseTestAllowHosts({ NODE_ENV: 'test', EGRESS_TEST_ALLOW_HOSTS: ' , ' }),
    ).toEqual([]);
  });

  it('descarta puertos invalidos y soporta IPv6 entre corchetes', () => {
    expect(
      parseTestAllowHosts({
        NODE_ENV: 'test',
        EGRESS_TEST_ALLOW_HOSTS: 'a.test:99999,b.test:abc,[::1]:8080,[::1]',
      }),
    ).toEqual([
      { host: '::1', port: 8080 },
      { host: '::1', port: null },
    ]);
  });

  it('el cliente ignora la allowlist en production y exige https', async () => {
    const s = await server((_req, res) => res.end('ok'));
    const c = createEgressClient({
      userAgent: UA,
      env: {
        NODE_ENV: 'production',
        EGRESS_TEST_ALLOW_HOSTS: `127.0.0.1:${s.port}`,
      },
    });
    expect(await codeOf(c.request({ url: `${s.origin}/` }))).toBe('NOT_HTTPS');
    expect(s.requests).toHaveLength(0);
  });

  it('el cliente ignora la allowlist con NODE_ENV=TEST y bloquea la IP', async () => {
    const s = await server((_req, res) => res.end('ok'));
    const c = createEgressClient({
      userAgent: UA,
      env: { NODE_ENV: 'TEST', EGRESS_TEST_ALLOW_HOSTS: `127.0.0.1:${s.port}` },
    });
    expect(
      await codeOf(c.request({ url: `https://127.0.0.1:${s.port}/` })),
    ).toBe('PORT_NOT_ALLOWED');
    expect(await codeOf(c.request({ url: 'https://127.0.0.1/' }))).toBe(
      'BLOCKED_ADDRESS',
    );
  });

  it('un host en la allowlist puede usar http y cualquier puerto', async () => {
    const s = await server((_req, res) => res.end('hola'));
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    const res = await c.request({ url: `${s.origin}/x` });
    expect(res.status).toBe(200);
    expect(res.text()).toBe('hola');
  });

  it('un puerto no incluido en la allowlist sigue sujeto a la politica completa', async () => {
    const s = await server((_req, res) => res.end('ok'));
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port + 1}`),
    });
    expect(await codeOf(c.request({ url: `${s.origin}/` }))).toBe('NOT_HTTPS');
  });

  it('redireccion desde un host de la allowlist hacia una IP privada no listada es rechazada', async () => {
    const targets = [
      ['https://10.0.0.5/', 'BLOCKED_ADDRESS'],
      ['https://169.254.169.254/latest/meta-data', 'BLOCKED_ADDRESS'],
      ['http://169.254.169.254/latest/meta-data', 'NOT_HTTPS'],
      ['https://[::1]/', 'BLOCKED_ADDRESS'],
    ] as const;
    for (const [target, expected] of targets) {
      const s = await server((_req, res) => {
        res.writeHead(302, { location: target }).end();
      });
      const c = createEgressClient({
        userAgent: UA,
        env: testEnv(`127.0.0.1:${s.port}`),
        resolver: neverResolver,
      });
      expect(await codeOf(c.request({ url: `${s.origin}/` }))).toBe(expected);
    }
  });
});

describe('politica de URL', () => {
  it.each([
    ['https://2130706433/', 'decimal'],
    ['https://0x7f.1/', 'hexadecimal'],
    ['https://017700000001/', 'octal'],
    ['https://127.1/', 'abreviada'],
    ['https://0/', 'cero'],
    ['https://[::1]/', 'IPv6 loopback'],
    ['https://[::ffff:7f00:1]/', 'IPv4 mapeada hex'],
    ['https://[::ffff:127.0.0.1]/', 'IPv4 mapeada punteada'],
    ['https://[64:ff9b::7f00:1]/', 'NAT64'],
    ['https://169.254.169.254/latest/meta-data/', 'metadatos'],
    ['https://10.0.0.5/', 'privada'],
    ['https://192.168.1.1/', 'privada'],
    ['https://100.64.0.1/', 'CGNAT'],
  ])('bloquea %s sin consultar DNS (%s)', async (url) => {
    expect(await codeOf(client().request({ url }))).toBe('BLOCKED_ADDRESS');
  });

  it('rechaza el esquema http aunque la IP sea privada', async () => {
    for (const url of [
      'http://2130706433/',
      'http://0x7f.1/',
      'http://017700000001/',
      'http://example.com/',
    ]) {
      expect(await codeOf(client().request({ url }))).toBe('NOT_HTTPS');
    }
  });

  it('rechaza file: y ftp:', async () => {
    expect(await codeOf(client().request({ url: 'file:///etc/passwd' }))).toBe(
      'NOT_HTTPS',
    );
    expect(await codeOf(client().request({ url: 'ftp://example.com/x' }))).toBe(
      'NOT_HTTPS',
    );
  });

  it('rechaza URLs con credenciales', async () => {
    expect(
      await codeOf(client().request({ url: 'https://user:pass@example.com/' })),
    ).toBe('URL_CREDENTIALS');
    expect(
      await codeOf(client().request({ url: 'https://user@example.com/' })),
    ).toBe('URL_CREDENTIALS');
  });

  it('rechaza puertos distintos de 443', async () => {
    expect(
      await codeOf(client().request({ url: 'https://example.com:8443/' })),
    ).toBe('PORT_NOT_ALLOWED');
    expect(
      await codeOf(client().request({ url: 'https://example.com:80/' })),
    ).toBe('PORT_NOT_ALLOWED');
  });

  it('rechaza URLs invalidas', async () => {
    expect(await codeOf(client().request({ url: 'not a url' }))).toBe(
      'INVALID_URL',
    );
    expect(await codeOf(client().request({ url: '' }))).toBe('INVALID_URL');
  });

  it('los errores de politica no son transitorios y los de red si', () => {
    for (const code of [
      'INVALID_URL',
      'NOT_HTTPS',
      'BLOCKED_ADDRESS',
      'RESPONSE_TOO_LARGE',
    ] as const) {
      expect(new EgressError(code, 'x').transient).toBe(false);
    }
    for (const code of ['DNS_FAILURE', 'TIMEOUT', 'NETWORK'] as const) {
      expect(new EgressError(code, 'x').transient).toBe(true);
    }
  });
});

describe('resolucion DNS', () => {
  it('rechaza un nombre que resuelve a mezcla de publica y privada', async () => {
    const c = client({
      resolver: () =>
        Promise.resolve([
          { address: '8.8.8.8', family: 4 },
          { address: '10.0.0.1', family: 4 },
        ]),
    });
    expect(await codeOf(c.request({ url: 'https://mixed.example/' }))).toBe(
      'BLOCKED_ADDRESS',
    );
  });

  it('rechaza un nombre que resuelve a loopback', async () => {
    const c = client({
      resolver: () => Promise.resolve([{ address: '127.0.0.1', family: 4 }]),
    });
    expect(await codeOf(c.request({ url: 'https://localhost/' }))).toBe(
      'BLOCKED_ADDRESS',
    );
  });

  it('rechaza IPv6 que embebe una IPv4 privada devuelta por DNS', async () => {
    const c = client({
      resolver: () =>
        Promise.resolve([{ address: '::ffff:10.0.0.1', family: 6 }]),
    });
    expect(await codeOf(c.request({ url: 'https://sneaky.example/' }))).toBe(
      'BLOCKED_ADDRESS',
    );
  });

  it('un fallo de DNS es DNS_FAILURE y transitorio', async () => {
    const c = client({
      resolver: () => Promise.reject(new Error('ENOTFOUND')),
    });
    try {
      await c.request({ url: 'https://nope.example/' });
      expect.unreachable();
    } catch (err) {
      expect((err as EgressError).code).toBe('DNS_FAILURE');
      expect((err as EgressError).transient).toBe(true);
    }
  });

  it('una respuesta DNS vacia es DNS_FAILURE', async () => {
    const c = client({ resolver: () => Promise.resolve([]) });
    expect(await codeOf(c.request({ url: 'https://empty.example/' }))).toBe(
      'DNS_FAILURE',
    );
  });
});

describe('fijacion de DNS (pinning)', () => {
  it('consulta el resolver una sola vez por salto y conecta a la IP validada', async () => {
    const s = await server((req, res) => res.end(`host=${req.headers.host}`));
    let calls = 0;
    const resolver = (): Promise<ResolvedAddress[]> => {
      calls++;
      // Primera respuesta: la IP validada. Un segundo lookup (rebinding) devolveria una IP publica inalcanzable.
      return Promise.resolve([
        calls === 1
          ? { address: '127.0.0.1', family: 4 }
          : { address: '203.0.113.9', family: 4 },
      ]);
    };
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`rebind.test:${s.port}`),
      resolver,
    });
    const res = await c.request({ url: `http://rebind.test:${s.port}/` });
    expect(res.status).toBe(200);
    expect(res.text()).toBe(`host=rebind.test:${s.port}`);
    expect(calls).toBe(1);
    expect(s.requests).toHaveLength(1);
  });

  it('el nombre no existe en DNS real: solo conecta porque usa la IP fijada', async () => {
    const s = await server((_req, res) => res.end('pinned'));
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`only-in-test.invalid:${s.port}`),
      resolver: () => Promise.resolve([{ address: '127.0.0.1', family: 4 }]),
    });
    expect(
      (
        await c.request({ url: `http://only-in-test.invalid:${s.port}/` })
      ).text(),
    ).toBe('pinned');
  });

  it('el closure de lookup devuelve solo las direcciones validadas', async () => {
    const lookup = createPinnedLookup([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1::1', family: 6 },
    ]);
    const single = await new Promise<[string, number | undefined]>(
      (resolve, reject) => {
        lookup('whatever.example', {}, (err, address, family) => {
          if (err) reject(err);
          else resolve([address as string, family]);
        });
      },
    );
    expect(single).toEqual(['93.184.216.34', 4]);

    const all = await new Promise<unknown>((resolve, reject) => {
      lookup('whatever.example', { all: true }, (err, address) => {
        if (err) reject(err);
        else resolve(address);
      });
    });
    expect(all).toEqual([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1::1', family: 6 },
    ]);
  });

  it('el closure de lookup filtra por familia y falla si no hay coincidencia', async () => {
    const lookup = createPinnedLookup([
      { address: '93.184.216.34', family: 4 },
    ]);
    const v6 = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      lookup('x.example', { family: 6 }, (err) => resolve(err));
    });
    expect(v6?.code).toBe('ENOTFOUND');
    const v4 = await new Promise<string>((resolve) => {
      lookup('x.example', { family: 4 }, (_err, address) =>
        resolve(address as string),
      );
    });
    expect(v4).toBe('93.184.216.34');
  });

  it('el closure de lookup ignora el hostname pedido (no re-resuelve)', async () => {
    const lookup = createPinnedLookup([
      { address: '93.184.216.34', family: 4 },
    ]);
    const out = await new Promise<string>((resolve) => {
      lookup('127.0.0.1.attacker.example', {}, (_err, address) =>
        resolve(address as string),
      );
    });
    expect(out).toBe('93.184.216.34');
  });
});

describe('redirecciones', () => {
  it('sigue una redireccion relativa', async () => {
    const s = await server((req, res) => {
      if (req.url === '/a') res.writeHead(302, { location: '/b?x=1' }).end();
      else res.end('final');
    });
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    const res = await c.request({ url: `${s.origin}/a` });
    expect(res.text()).toBe('final');
    expect(res.url).toBe(`${s.origin}/b?x=1`);
    expect(res.redirects).toEqual([`${s.origin}/b?x=1`]);
  });

  it('un bucle de redirecciones mayor a 3 saltos falla con TOO_MANY_REDIRECTS', async () => {
    const s = await server((_req, res) => {
      res.writeHead(302, { location: '/loop' }).end();
    });
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    expect(await codeOf(c.request({ url: `${s.origin}/loop` }))).toBe(
      'TOO_MANY_REDIRECTS',
    );
    expect(s.requests).toHaveLength(4);
  });

  it('permite exactamente maxRedirects saltos', async () => {
    const s = await server((req, res) => {
      const n = Number(req.url?.slice(1) ?? '0');
      if (n < 3) res.writeHead(301, { location: `/${n + 1}` }).end();
      else res.end('done');
    });
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    const res = await c.request({ url: `${s.origin}/0` });
    expect(res.text()).toBe('done');
    expect(res.redirects).toHaveLength(3);
  });

  it('con sameHostRedirectsOnly una redireccion a otro host se rechaza ANTES de solicitarla', async () => {
    const other = await server((_req, res) => res.end('otro host'));
    const s = await server((req, res) => {
      if (req.url === '/mismo')
        res.writeHead(302, { location: '/destino' }).end();
      else if (req.url === '/destino') res.end('ok');
      else res.writeHead(302, { location: `${other.origin}/x` }).end();
    });
    // 127.0.0.1 and localhost are different hosts that both resolve locally.
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`, `localhost:${other.port}`),
    });
    const same = await c.request({
      url: `${s.origin}/mismo`,
      sameHostRedirectsOnly: true,
    });
    expect(same.text()).toBe('ok');
    const crossing = `http://localhost:${other.port}/x`;
    const t = await server((_req, res) =>
      res.writeHead(302, { location: crossing }).end(),
    );
    const c2 = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${t.port}`, `localhost:${other.port}`),
    });
    expect(
      await codeOf(
        c2.request({ url: `${t.origin}/a`, sameHostRedirectsOnly: true }),
      ),
    ).toBe('REDIRECT_BLOCKED');
    expect(other.requests).toHaveLength(0);
    // Without the option the redirect is followed (existing behaviour).
    expect((await c2.request({ url: `${t.origin}/a` })).text()).toBe(
      'otro host',
    );
  });

  it('una redireccion sin Location es REDIRECT_INVALID', async () => {
    const s = await server((_req, res) => {
      res.writeHead(302).end();
    });
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    expect(await codeOf(c.request({ url: `${s.origin}/` }))).toBe(
      'REDIRECT_INVALID',
    );
  });

  it('una redireccion con Location imposible de resolver es REDIRECT_INVALID', async () => {
    const s = await server((_req, res) => {
      res.writeHead(302, { location: 'https://' }).end();
    });
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    expect(await codeOf(c.request({ url: `${s.origin}/` }))).toBe(
      'REDIRECT_INVALID',
    );
  });

  it('rechaza una redireccion a http no incluido en la allowlist', async () => {
    const s = await server((_req, res) => {
      res.writeHead(302, { location: 'http://public.example/x' }).end();
    });
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    expect(await codeOf(c.request({ url: `${s.origin}/` }))).toBe('NOT_HTTPS');
  });

  it('rechaza una redireccion a un puerto no permitido', async () => {
    const s = await server((_req, res) => {
      res.writeHead(302, { location: 'https://public.example:8443/x' }).end();
    });
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    expect(await codeOf(c.request({ url: `${s.origin}/` }))).toBe(
      'PORT_NOT_ALLOWED',
    );
  });

  it('rechaza una redireccion a un nombre que resuelve a IP privada', async () => {
    const s = await server((_req, res) => {
      res.writeHead(302, { location: 'https://internal.example/admin' }).end();
    });
    let calls = 0;
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
      resolver: () => {
        calls++;
        return Promise.resolve([{ address: '10.0.0.9', family: 4 }]);
      },
    });
    expect(await codeOf(c.request({ url: `${s.origin}/` }))).toBe(
      'BLOCKED_ADDRESS',
    );
    expect(calls).toBe(1);
  });

  it('el resolver se consulta una vez por salto', async () => {
    const b = await server((_req, res) => res.end('b'));
    const a = await server((_req, res) => {
      res.writeHead(302, { location: `http://hop-b.test:${b.port}/` }).end();
    });
    const asked: string[] = [];
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`hop-a.test:${a.port}`, `hop-b.test:${b.port}`),
      resolver: (host) => {
        asked.push(host);
        return Promise.resolve([{ address: '127.0.0.1', family: 4 }]);
      },
    });
    const res = await c.request({ url: `http://hop-a.test:${a.port}/` });
    expect(res.text()).toBe('b');
    expect(asked).toEqual(['hop-a.test', 'hop-b.test']);
  });

  it('301/302/303 sobre POST pasan a GET sin cuerpo; 307/308 conservan metodo y cuerpo', async () => {
    const s = await server((req, res) => {
      if (req.url?.startsWith('/r')) {
        const status = Number(req.url.slice(2));
        res.writeHead(status, { location: '/target' }).end();
      } else res.end('ok');
    });
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    for (const status of [301, 302, 303]) {
      s.requests.length = 0;
      await c.request({
        url: `${s.origin}/r-${status}`.replace('-', ''),
        method: 'POST',
        body: 'payload',
      });
      expect(s.requests.at(-1)).toMatchObject({
        method: 'GET',
        url: '/target',
        body: '',
      });
    }
    for (const status of [307, 308]) {
      s.requests.length = 0;
      await c.request({
        url: `${s.origin}/r${status}`,
        method: 'POST',
        body: 'payload',
      });
      expect(s.requests.at(-1)).toMatchObject({
        method: 'POST',
        url: '/target',
        body: 'payload',
      });
    }
  });

  it('las redirecciones entre hosts descartan Authorization y Cookie; las del mismo host las conservan', async () => {
    const target = await server((req, res) => {
      res.end(
        JSON.stringify({
          auth: req.headers.authorization ?? null,
          cookie: req.headers.cookie ?? null,
          token: req.headers['x-token'] ?? null,
          accept: req.headers.accept ?? null,
        }),
      );
    });
    const origin = await server((req, res) => {
      if (req.url === '/cross')
        res
          .writeHead(302, {
            location: `http://other-host.test:${target.port}/`,
          })
          .end();
      else if (req.url === '/same')
        res.writeHead(302, { location: '/echo' }).end();
      else res.end(JSON.stringify({ auth: req.headers.authorization ?? null }));
    });
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(
        `127.0.0.1:${origin.port}`,
        `other-host.test:${target.port}`,
      ),
      resolver: () => Promise.resolve([{ address: '127.0.0.1', family: 4 }]),
    });
    const headers = {
      Authorization: 'Bearer secret',
      Cookie: 'sid=1',
      'X-Token': 'abc',
      Accept: 'text/html',
    };
    const cross = JSON.parse(
      (await c.request({ url: `${origin.origin}/cross`, headers })).text(),
    );
    expect(cross).toEqual({
      auth: null,
      cookie: null,
      token: null,
      accept: 'text/html',
    });
    const same = JSON.parse(
      (await c.request({ url: `${origin.origin}/same`, headers })).text(),
    );
    expect(same.auth).toBe('Bearer secret');
  });
});

describe('cabeceras y respuesta', () => {
  it('envia siempre el User-Agent configurado e ignora el del llamante', async () => {
    const s = await server((req, res) =>
      res.end(String(req.headers['user-agent'])),
    );
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    const res = await c.request({
      url: `${s.origin}/`,
      headers: {
        'User-Agent': 'Evil/1.0',
        'user-agent': 'Evil/2.0',
        'X-Other': 'kept',
      },
    });
    expect(res.text()).toBe(UA);
    expect(s.requests[0]?.headers['x-other']).toBe('kept');
  });

  it('devuelve cabeceras en minusculas y no lanza por codigos HTTP de error', async () => {
    const s = await server((_req, res) => {
      res.writeHead(503, { 'X-Custom-Header': 'Valor' }).end('down');
    });
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    const res = await c.request({ url: `${s.origin}/` });
    expect(res.status).toBe(503);
    expect(res.headers['x-custom-header']).toBe('Valor');
    expect(res.text()).toBe('down');
    expect(res.body).toBeInstanceOf(Buffer);
  });

  it('soporta HEAD sin cuerpo y POST con cuerpo', async () => {
    const s = await server((req, res) =>
      res.end(req.method === 'POST' ? 'got' : 'body'),
    );
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    expect(
      (await c.request({ url: `${s.origin}/`, method: 'HEAD' })).body.length,
    ).toBe(0);
    await c.request({
      url: `${s.origin}/`,
      method: 'POST',
      body: Buffer.from('datos'),
      headers: { 'content-type': 'text/plain' },
    });
    expect(s.requests.at(-1)).toMatchObject({ method: 'POST', body: 'datos' });
  });
});

describe('Retry-After', () => {
  const fixedNow = Date.parse('2026-01-01T00:00:00Z');

  async function retryAfter(value: string | undefined): Promise<number | null> {
    const s = await server((_req, res) => {
      res
        .writeHead(429, value === undefined ? {} : { 'retry-after': value })
        .end();
    });
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
      now: () => fixedNow,
    });
    return (await c.request({ url: `${s.origin}/` })).retryAfterMs;
  }

  it('interpreta segundos', async () => {
    expect(await retryAfter('120')).toBe(120_000);
    expect(await retryAfter('0')).toBe(0);
  });

  it('interpreta fecha HTTP', async () => {
    expect(await retryAfter(new Date(fixedNow + 30_000).toUTCString())).toBe(
      30_000,
    );
  });

  it('una fecha pasada es 0', async () => {
    expect(await retryAfter(new Date(fixedNow - 60_000).toUTCString())).toBe(0);
  });

  it('devuelve null si falta o es invalido', async () => {
    expect(await retryAfter(undefined)).toBeNull();
    expect(await retryAfter('pronto')).toBeNull();
  });
});

describe('timeouts', () => {
  it('el plazo total corta un servidor que nunca responde', async () => {
    const s = await server(() => undefined);
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    try {
      await c.request({ url: `${s.origin}/`, timeoutMs: 150 });
      expect.unreachable();
    } catch (err) {
      expect((err as EgressError).code).toBe('TIMEOUT');
      expect((err as EgressError).transient).toBe(true);
    }
  });

  it('el timeout de cabeceras corta un servidor que no envia cabeceras', async () => {
    const s = await server(() => undefined);
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
      headersTimeoutMs: 100,
    });
    expect(await codeOf(c.request({ url: `${s.origin}/` }))).toBe('TIMEOUT');
  });

  it('el timeout de cuerpo corta una respuesta que se queda a medias', async () => {
    const s = await server((_req, res) => {
      res.writeHead(200, { 'content-length': '100' });
      res.write('parcial');
    });
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
      bodyTimeoutMs: 100,
    });
    expect(await codeOf(c.request({ url: `${s.origin}/` }))).toBe('TIMEOUT');
  });

  it('un puerto cerrado es NETWORK y transitorio', async () => {
    const s = await server((_req, res) => res.end());
    const { port } = s;
    await s.close();
    servers.splice(servers.indexOf(s), 1);
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${port}`),
    });
    try {
      await c.request({ url: `http://127.0.0.1:${port}/` });
      expect.unreachable();
    } catch (err) {
      expect((err as EgressError).code).toBe('NETWORK');
      expect((err as EgressError).transient).toBe(true);
    }
  });
});

describe('tope de tamano', () => {
  it('rechaza pronto por content-length declarado', async () => {
    const s = await server((_req, res) => {
      res.writeHead(200, { 'content-length': '1000' });
      res.end('x'.repeat(1000));
    });
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    expect(
      await codeOf(c.request({ url: `${s.origin}/`, maxBytes: 100 })),
    ).toBe('RESPONSE_TOO_LARGE');
  });

  it('aborta el streaming al superar el tope sin content-length', async () => {
    const s = await server((_req, res) => {
      res.writeHead(200);
      const timer = setInterval(() => {
        if (res.destroyed) clearInterval(timer);
        else res.write('x'.repeat(1024));
      }, 1);
      res.on('close', () => clearInterval(timer));
    });
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
      maxResponseBytes: 4096,
    });
    expect(
      await codeOf(c.request({ url: `${s.origin}/`, timeoutMs: 5000 })),
    ).toBe('RESPONSE_TOO_LARGE');
  });

  it('usa maxResponseBytes por defecto y permite respuestas dentro del tope', async () => {
    const s = await server((_req, res) => res.end('x'.repeat(50)));
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
      maxResponseBytes: 50,
    });
    expect((await c.request({ url: `${s.origin}/` })).body.length).toBe(50);
    expect(await codeOf(c.request({ url: `${s.origin}/`, maxBytes: 49 }))).toBe(
      'RESPONSE_TOO_LARGE',
    );
  });

  it('con truncateAtMaxBytes devuelve el cuerpo cortado en el tope', async () => {
    const s = await server((_req, res) => res.end('abcdefghij'));
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
    });
    const res = await c.request({
      url: `${s.origin}/`,
      maxBytes: 4,
      truncateAtMaxBytes: true,
    });
    expect(res.text()).toBe('abcd');
    expect(res.truncated).toBe(true);
  });
});

describe('limitador por host en el cliente', () => {
  function fakeTime() {
    let t = 5_000_000;
    const sleeps: number[] = [];
    return {
      now: () => t,
      sleep: (ms: number) => {
        sleeps.push(ms);
        t += ms;
        return Promise.resolve();
      },
      sleeps,
    };
  }

  it('espaciando peticiones consecutivas al mismo host segun minIntervalMs', async () => {
    const s = await server((_req, res) => res.end('ok'));
    const time = fakeTime();
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
      ...time,
    });
    await c.request({ url: `${s.origin}/1`, minIntervalMs: 1000 });
    await c.request({ url: `${s.origin}/2`, minIntervalMs: 1000 });
    expect(time.sleeps).toEqual([1000]);
  });

  it('sin minIntervalMs no espera', async () => {
    const s = await server((_req, res) => res.end('ok'));
    const time = fakeTime();
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
      ...time,
    });
    await c.request({ url: `${s.origin}/1` });
    await c.request({ url: `${s.origin}/2` });
    expect(time.sleeps).toEqual([]);
  });

  it('los saltos de redireccion tambien cuentan para el espaciado', async () => {
    const s = await server((req, res) => {
      if (req.url === '/a') res.writeHead(302, { location: '/b' }).end();
      else res.end('ok');
    });
    const time = fakeTime();
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
      ...time,
    });
    await c.request({ url: `${s.origin}/a`, minIntervalMs: 500 });
    expect(time.sleeps).toEqual([500]);
    expect(s.requests).toHaveLength(2);
  });

  it('serializa peticiones concurrentes al mismo host', async () => {
    const s = await server((_req, res) => res.end('ok'));
    const time = fakeTime();
    const c = createEgressClient({
      userAgent: UA,
      env: testEnv(`127.0.0.1:${s.port}`),
      ...time,
    });
    await Promise.all(
      [1, 2, 3].map((i) =>
        c.request({ url: `${s.origin}/${i}`, minIntervalMs: 1000 }),
      ),
    );
    expect(time.sleeps).toEqual([1000, 1000]);
  });
});
