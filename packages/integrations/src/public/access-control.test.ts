import { describe, expect, it } from 'vitest';
import { detectAccessControl, visibleTextLength } from './access-control.js';

const html = (title: string, body: string, head = '') =>
  `<!doctype html><html><head><title>${title}</title>${head}</head><body>${body}</body></html>`;
const view = (
  status: number,
  body: string,
  extra: {
    headers?: Record<string, string>;
    hasProductData?: boolean;
  } = {},
) => ({ status, headers: extra.headers ?? {}, body, ...extra });

const LONG_TEXT = 'Resina compuesta fotopolimerizable. '.repeat(120);

describe('detectAccessControl', () => {
  it.each([401, 403, 429])(
    'un %i es un control de acceso, con cualquier cuerpo',
    (status) => {
      expect(detectAccessControl(view(status, ''))).toEqual({
        code: `ACCESS_HTTP_${status}`,
        reason: `status ${status}`,
      });
      expect(
        detectAccessControl(
          view(status, '<html>normal</html>', { hasProductData: true }),
        ),
      ).toMatchObject({ code: `ACCESS_HTTP_${status}` });
    },
  );

  it.each([200, 404, 500, 502, 503])(
    'un %i sin marcas no es un control de acceso',
    (status) => {
      expect(
        detectAccessControl(view(status, html('Tienda', LONG_TEXT))),
      ).toBeNull();
    },
  );

  it('el encabezado cf-mitigated: challenge lo es, con cualquier estado', () => {
    expect(
      detectAccessControl(
        view(200, html('x', 'ok'), {
          headers: { 'cf-mitigated': 'challenge' },
        }),
      ),
    ).toEqual({ code: 'ACCESS_CHALLENGE', reason: 'cf-mitigated header' });
    expect(
      detectAccessControl(
        view(503, '', { headers: { 'cf-mitigated': 'Challenge' } }),
      ),
    ).toMatchObject({ code: 'ACCESS_CHALLENGE' });
  });

  describe('desafío de Cloudflare (marcas fuertes)', () => {
    it.each([
      [
        'opciones del desafío',
        html('x', '<script>window._cf_chl_opt={cvId:"3"};</script>'),
        'cloudflare-challenge-options',
      ],
      [
        'plataforma de desafío (orchestrate)',
        html(
          'x',
          '<script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1?ray=1"></script>',
        ),
        'cloudflare-challenge-platform',
      ],
      [
        'formulario del desafío',
        html(
          'x',
          '<form id="challenge-form" action="/?__cf_chl_f_tk=1"></form>',
        ),
        'challenge-form',
      ],
      [
        'verificación de navegador',
        html('x', '<div class="cf-browser-verification"></div>'),
        'cloudflare-browser-verification',
      ],
      [
        'PerimeterX',
        html('x', '<div id="px-captcha"></div>'),
        'perimeterx-captcha',
      ],
      [
        'DataDome',
        html(
          'x',
          '<iframe src="https://geo.captcha-delivery.com/captcha/"></iframe>',
        ),
        'datadome-captcha',
      ],
    ])(
      '%s se detecta incluso si el estado es 200 y la página parece de producto',
      (_n, body, reason) => {
        expect(
          detectAccessControl(view(200, body, { hasProductData: true })),
        ).toEqual({ code: 'ACCESS_CHALLENGE', reason });
      },
    );

    it('una página de desafío con 503 también', () => {
      expect(
        detectAccessControl(
          view(
            503,
            html('Just a moment...', '<script>window._cf_chl_opt={}</script>'),
          ),
        ),
      ).toMatchObject({ code: 'ACCESS_CHALLENGE' });
    });
  });

  describe('captcha (marcas débiles)', () => {
    it.each([
      [
        'formulario con captcha',
        html(
          'Verificación',
          '<form action="/captcha/verify"><input name="x"></form>',
        ),
      ],
      [
        'widget de reCAPTCHA',
        html(
          'Verificación',
          '<div class="g-recaptcha" data-sitekey="k"></div>',
        ),
      ],
      [
        'widget de hCaptcha',
        html('Verificación', '<div class="h-captcha" data-sitekey="k"></div>'),
      ],
      ['título "Just a moment"', html('Just a moment...', '<p>espere</p>')],
      [
        'título "Attention Required"',
        html('Attention Required! | Cloudflare', '<p>x</p>'),
      ],
      ['título "Access denied"', html('Access Denied', '<p>x</p>')],
    ])(
      '%s en una página corta sin datos de producto es un desafío',
      (_n, body) => {
        expect(detectAccessControl(view(200, body))).toMatchObject({
          code: 'ACCESS_CHALLENGE',
        });
      },
    );

    it('un widget de captcha en una página de producto real no detiene la ejecución', () => {
      const body = html(
        'Resina',
        `<div class="g-recaptcha" data-sitekey="k"></div><p>${LONG_TEXT}</p>`,
      );
      expect(
        detectAccessControl(view(200, body, { hasProductData: true })),
      ).toBeNull();
    });

    it('un widget de captcha en una página larga sin datos de producto (por ejemplo, el pie de un blog) tampoco', () => {
      const body = html(
        'Blog',
        `<p>${LONG_TEXT}</p><footer><div class="g-recaptcha" data-sitekey="k"></div></footer>`,
      );
      expect(visibleTextLength(body)).toBeGreaterThan(1500);
      expect(detectAccessControl(view(200, body))).toBeNull();
    });

    it('el script pasivo /cdn-cgi/challenge-platform/scripts/jsd de Cloudflare no es un desafío', () => {
      const body = html(
        'Resina',
        `<p>${LONG_TEXT}</p><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>`,
      );
      expect(
        detectAccessControl(view(200, body, { hasProductData: true })),
      ).toBeNull();
      expect(detectAccessControl(view(200, body))).toBeNull();
    });
  });

  it('visibleTextLength ignora scripts, estilos y etiquetas', () => {
    expect(
      visibleTextLength(
        '<style>a{}</style><script>var x="muchomuchomucho"</script><p>Hola <b>mundo</b></p>',
      ),
    ).toBe('Hola mundo'.length);
  });
});
