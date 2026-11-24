import { signedInUser } from './support/app';
import { SEARCH, SOURCES, SUPPLIERS } from './support/search-seed';
import {
  expect,
  offerTitled,
  openDetail,
  expectNoQuantityShown,
  expectNoStockQuantityInJson,
  resultGroups,
  runSearch,
  runSearchCapturing,
  shown,
  test,
} from './support/search';

// HU-003 search, HU-004 visible classification, HU-005 contact and HU-006
// errors and traceability, against the real API and the seeded catalog.

test.describe('HU-003 búsqueda', () => {
  test('finds by text without caring about case, accents or small typos', async ({
    page,
  }) => {
    await signedInUser(page, 'text');
    await page.goto('/search');
    for (const text of ['ionoseal', 'IONÓSEAL', 'ionoseel']) {
      await runSearch(page, text);
      await expect(page).toHaveURL(new RegExp(`q=${encodeURIComponent(text)}`));
      await expect(shown(page, 'result-count')).toContainText('1 resultado');
      await expect(
        resultGroups(page).first().getByRole('heading', { level: 3 }),
      ).toHaveText('Ionoseal Cemento');
    }
  });

  test('an exact code comes first, before text matches', async ({ page }) => {
    await signedInUser(page, 'code');
    await page.goto('/search');
    await runSearch(page, SEARCH.ionosealCode);
    const groups = resultGroups(page);
    await expect(groups.first()).toHaveAttribute('data-testid', 'variant');
    await expect(groups.first().getByRole('heading', { level: 3 })).toHaveText(
      'Ionoseal Cemento',
    );
    // The text match that is not that code comes later, as "Sin clasificar".
    const decoy = page.locator('article[data-testid="unclassified"]:visible');
    await expect(decoy).toContainText(SEARCH.unclassifiedTitle);
    await expect(decoy.getByText('Sin clasificar')).toBeVisible();
    await expect(decoy.getByText(/Coincidencia/)).toHaveCount(0);
  });

  test('a barcode finds the product too', async ({ page }) => {
    await signedInUser(page, 'gtin');
    await page.goto('/search');
    await runSearch(page, SEARCH.ionosealGtin);
    await expect(
      resultGroups(page).first().getByRole('heading', { level: 3 }),
    ).toHaveText('Ionoseal Cemento');
  });

  test('brand and attribute filters apply together and live in the URL', async ({
    page,
  }) => {
    await signedInUser(page, 'filters');
    await page.goto('/search');
    await runSearch(page, 'cemento');
    await expect(shown(page, 'result-count')).toContainText('29 resultados');

    const filters = page.locator('form[aria-label="Filtros"]:visible');
    await filters.getByLabel('Tono').selectOption('B2');
    await expect(page).toHaveURL(/attr\.shade=B2/);
    await expect(shown(page, 'result-count')).toContainText('2 resultados');
    await expect(resultGroups(page)).toHaveCount(2);

    await filters
      .getByLabel('Marca')
      .selectOption({ label: 'Laboratorio Búsqueda (11)' });
    await expect(page).toHaveURL(/brand=laboratorio-busqueda/);
    await expect(shown(page, 'result-count')).toContainText('1 resultado');
    await expect(
      resultGroups(page).first().getByRole('heading', { level: 3 }),
    ).toHaveText('Vitrofill Cemento');

    // Back removes the last filter; the page reflects the URL.
    await page.goBack();
    await expect(page).not.toHaveURL(/brand=/);
    await expect(shown(page, 'result-count')).toContainText('2 resultados');
    await page.goForward();
    await expect(shown(page, 'result-count')).toContainText('1 resultado');

    await filters.getByRole('button', { name: 'Limpiar filtros' }).click();
    await expect(shown(page, 'result-count')).toContainText('29 resultados');
  });

  test('pagination gives 20 per page without repeats and shows the total', async ({
    page,
  }) => {
    await signedInUser(page, 'pages');
    await page.goto(`/search?q=${SEARCH.paged}`);
    await expect(shown(page, 'result-count')).toHaveText(
      `${SEARCH.pagedTotal} resultados · página 1 de 2`,
    );
    await expect(resultGroups(page)).toHaveCount(20);
    const first = await resultGroups(page).locator('h3').allTextContents();

    await page.getByRole('link', { name: 'Siguiente' }).click();
    await expect(page).toHaveURL(/page=2/);
    await expect(shown(page, 'result-count')).toHaveText(
      `${SEARCH.pagedTotal} resultados · página 2 de 2`,
    );
    await expect(resultGroups(page)).toHaveCount(5);
    const second = await resultGroups(page).locator('h3').allTextContents();
    expect(new Set([...first, ...second]).size).toBe(SEARCH.pagedTotal);
    await expect(
      page.getByTestId('page-info').filter({ visible: true }),
    ).toHaveText('Página 2 de 2');

    await page.goBack();
    await expect(resultGroups(page)).toHaveCount(20);
  });

  test('an empty search says "sin resultados", not an error', async ({
    page,
  }) => {
    await signedInUser(page, 'empty');
    await page.goto('/search');
    await runSearch(page, SEARCH.nothing);
    await expect(shown(page, 'empty-results')).toContainText(
      `Sin resultados para «${SEARCH.nothing}»`,
    );
    await expect(shown(page, 'search-error')).toHaveCount(0);
    await expect(shown(page, 'result-count')).toContainText('0 resultados');
    await expect(resultGroups(page)).toHaveCount(0);
  });

  test('an invalid query is explained, from the box and from the URL', async ({
    page,
  }) => {
    await signedInUser(page, 'invalid');
    await page.goto('/search');
    const requests: string[] = [];
    page.on('request', (request) => {
      if (
        request.method() === 'POST' &&
        request.url().endsWith('/api/search')
      ) {
        requests.push(request.url());
      }
    });
    await runSearch(page, 'a');
    await expect(
      page.getByText('La consulta debe tener al menos 2 caracteres útiles'),
    ).toBeVisible();
    await runSearch(page, 'x'.repeat(201));
    await expect(
      page.getByText(/no puede superar los 200 caracteres/),
    ).toBeVisible();
    await page.goto('/search?q=a');
    await expect(
      page.getByText('La consulta debe tener al menos 2 caracteres útiles'),
    ).toBeVisible();
    expect(requests).toHaveLength(0);
    const history = await (
      await page.request.get('/api/search/history')
    ).json();
    expect(history.total).toBe(0);
  });
});

test.describe('HU-004 clasificación visible', () => {
  test('every offer shows its level with an explanation, and the evidence in the detail', async ({
    page,
  }) => {
    await signedInUser(page, 'levels');
    await page.goto(`/search?q=${SEARCH.ionoplus}`);
    await expect(resultGroups(page)).toHaveCount(1);

    const exact = offerTitled(page, 'Ionoplus Cemento B1 15 g');
    await expect(exact.getByText('Coincidencia exacta')).toBeVisible();
    await expect(exact.getByText(/Es el mismo producto/)).toBeVisible();

    const possible = offerTitled(page, SEARCH.possibleTitle).filter({
      hasNotText: 'Cemento B1',
    });
    await expect(possible.getByText('Coincidencia posible')).toBeVisible();
    await expect(
      possible.getByText(/no declara algunos atributos/),
    ).toBeVisible();
    // What could not be confirmed is highlighted, without opening the detail.
    await expect(possible.getByTestId('differences')).toContainText('Tono');
    await expect(exact.getByTestId('differences')).toHaveCount(0);

    await openDetail(exact);
    await expect(exact.getByTestId('evidence')).toContainText(
      'Marca, línea y todos los atributos coinciden',
    );
    await expect(exact.getByTestId('evidence')).toContainText('Tono');
    await openDetail(possible);
    await expect(possible.getByTestId('evidence')).toContainText(
      'Misma marca y línea, con atributos sin declarar por la fuente',
    );
    await expect(possible.getByTestId('evidence')).toContainText(
      'Sin confirmar: Tono',
    );
  });

  test('alternatives are apart from the matches and carry the non-equivalence warning', async ({
    page,
  }) => {
    await signedInUser(page, 'alternatives');
    await page.goto(`/search?q=${SEARCH.ionoseal}`);
    const alternatives = shown(page, 'alternatives');
    await expect(alternatives).toBeVisible();
    await expect(
      alternatives.getByTestId('alternatives-warning'),
    ).toContainText('no son un equivalente clínico');
    await expect(
      alternatives.getByRole('heading', {
        level: 3,
        name: 'Vitrofill Cemento',
      }),
    ).toBeVisible();
    await expect(
      alternatives.locator('[data-level="ALTERNATIVE"]').first(),
    ).toBeVisible();
    // The main results hold only the searched product.
    await expect(resultGroups(page)).toHaveCount(1);
    await expect(
      page
        .locator('article[data-testid="variant"]:visible')
        .getByText('Vitrofill'),
    ).toHaveCount(0);
  });

  test('shows source and last verification date; no per-unit price unless provided', async ({
    page,
  }) => {
    await signedInUser(page, 'source');
    await page.goto(`/search?q=${SEARCH.ionoseal}`);
    const offer = offerTitled(page, SEARCH.exactTitle);
    await expect(offer).toContainText(`${SUPPLIERS.main} · ${SOURCES.main}`);
    await expect(offer.getByText('Última verificación')).toBeVisible();
    await expect(offer).toContainText('15990 CLP');
    await expect(offer).toContainText('IVA incluido');
    await expect(offer).toContainText('Precio por unidad');
    await expect(offer).toContainText('1599 CLP');
    await expect(offer).toContainText('Despacho en 48 horas');
    await expect(offer.getByTestId('stale-badge')).toHaveCount(0);
    await expect(offer.getByTestId('verified-ago')).toContainText(
      /^Verificado hace /,
    );
  });

  test('stock shows its trust level and never an exact quantity', async ({
    page,
  }) => {
    await signedInUser(page, 'stock');
    await page.goto('/search');
    // Depends on the seed: ion-b2 declares stock 8 in a FILE_IMPORT source
    // that is not a private integration, so it is REPORTED, not CONFIRMED.
    const body = await runSearchCapturing(page, SEARCH.ionoseal);
    expectNoStockQuantityInJson(body);
    const offer = offerTitled(page, SEARCH.exactTitle);
    await expect(offer).toContainText('Disponible según el proveedor');
    await expectNoQuantityShown(offer);
  });

  test('unknown price and stock are never estimated', async ({ page }) => {
    await signedInUser(page, 'unknown');
    await page.goto(`/search?q=${SEARCH.ionoseal}`);
    const offer = offerTitled(page, SEARCH.unknownTitle);
    await expect(offer).toContainText('Precio por consultar');
    await expect(offer).toContainText('Stock desconocido');
    await expect(offer).toContainText(
      'Despacho por confirmar con el proveedor',
    );
    await expect(offer.getByText('Precio por unidad')).toHaveCount(0);
    await expect(offer).not.toContainText('IVA');
  });
});

test.describe('HU-006 cobertura parcial, errores y trazabilidad', () => {
  test('a source whose last sync failed is named and its offers are marked outdated', async ({
    page,
  }) => {
    await signedInUser(page, 'stale');
    await page.goto(`/search?q=${SEARCH.ionoseal}`);
    const banner = shown(page, 'partial-coverage');
    await expect(banner).toContainText('La cobertura puede estar incompleta');
    await expect(banner).toContainText(`${SOURCES.late} (${SUPPLIERS.late})`);

    const late = offerTitled(page, SEARCH.lateTitle);
    await expect(late.getByTestId('stale-badge')).toHaveText('Desactualizado');
    // Stale stock never reads as available.
    await expect(late).toContainText('Stock desactualizado');
    await expect(late).not.toContainText('Disponible');
    await expect(late.getByTestId('stale-note')).toContainText(
      'Última verificación',
    );
    await expect(late.getByTestId('stale-note')).toContainText(
      'última actualización de esta fuente falló',
    );
    await expect(late.getByTestId('verified-ago')).toHaveCount(0);
    // The other sources are not marked.
    await expect(
      offerTitled(page, SEARCH.exactTitle).getByTestId('stale-badge'),
    ).toHaveCount(0);

    // A search that does not involve that source has no warning.
    await page.goto(`/search?q=${SEARCH.paged}`);
    await expect(shown(page, 'result-count')).toBeVisible();
    await expect(shown(page, 'partial-coverage')).toHaveCount(0);
  });

  test('a failure shows the reference code and a retry, never "sin resultados"', async ({
    page,
  }) => {
    await signedInUser(page, 'failure');
    await page.route('**/api/search', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 503,
          code: 'SEARCH_FAILED',
          message: 'No pudimos completar la búsqueda.',
          requestId: 'req-e2e-4821',
          retryable: true,
        }),
      });
    });
    await page.goto(`/search?q=${SEARCH.ionoseal}`);
    const error = shown(page, 'search-error');
    await expect(error).toBeVisible();
    await expect(error.getByTestId('request-id')).toHaveText('req-e2e-4821');
    await expect(error).not.toContainText(/SEARCH_FAILED|Prisma|stack/i);
    await expect(shown(page, 'empty-results')).toHaveCount(0);
    await expect(resultGroups(page)).toHaveCount(0);

    // The failure is gone: retrying runs the search again.
    await page.unroute('**/api/search');
    await error.getByRole('button', { name: 'Reintentar' }).click();
    await expect(shown(page, 'result-count')).toContainText('1 resultado');
    await expect(shown(page, 'search-error')).toHaveCount(0);
  });

  test('the network failing is an error too', async ({ page }) => {
    await signedInUser(page, 'offline');
    await page.route('**/api/search', (route) =>
      route.request().method() === 'POST' ? route.abort() : route.continue(),
    );
    await page.goto(`/search?q=${SEARCH.ionoseal}`);
    await expect(shown(page, 'search-error')).toBeVisible();
    await expect(shown(page, 'empty-results')).toHaveCount(0);
  });
});

test.describe('HU-005 contacto comercial', () => {
  test('channels open only on click, in another tab, and the message never says it was sent', async ({
    page,
    context,
  }) => {
    const user = await signedInUser(page, 'contact', 'Camila Rojas');
    const hits: string[] = [];
    await context.route('https://wa.me/**', async (route) => {
      hits.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<title>wa</title>',
      });
    });
    let opened = 0;
    context.on('page', () => {
      opened += 1;
    });

    await page.goto(`/search?q=${SEARCH.ionoseal}`);
    const offer = offerTitled(page, SEARCH.exactTitle);
    await openDetail(offer);

    const links = offer.getByTestId('contact').getByRole('link');
    await expect(links).toHaveText([
      'WhatsApp',
      'Correo',
      'Teléfono',
      'Página del producto',
    ]);
    // Unsafe or insecure registered values are not shown.
    await expect(links).toHaveCount(4);
    for (const link of await links.all()) {
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
    const hrefs = await links.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('href') ?? ''),
    );
    expect(hrefs.every((href) => !/^(javascript|data|http):/i.test(href))).toBe(
      true,
    );
    const whatsapp = new URL(hrefs[0] as string);
    expect(whatsapp.origin + whatsapp.pathname).toBe(
      `https://wa.me/${SEARCH.whatsapp}`,
    );
    // Prefilled with the product name and code only; nothing about the user.
    const text = whatsapp.searchParams.get('text') ?? '';
    expect(text).toContain(SEARCH.exactTitle);
    expect(text).toContain('BSQ-ion-b2');
    expect(text).not.toContain(user.email);
    expect(text).not.toContain('Camila');
    expect(hrefs[1]).toMatch(new RegExp(`^mailto:${SEARCH.email}\\?`));
    expect(hrefs[2]).toBe(`tel:${SEARCH.phone}`);

    // Nothing opened or contacted without a click.
    await expect(offer.getByTestId('contact-status')).toBeEmpty();
    expect(opened).toBe(0);
    expect(hits).toHaveLength(0);

    const popup = context.waitForEvent('page');
    await links.nth(0).click();
    expect((await popup).url()).toContain(`https://wa.me/${SEARCH.whatsapp}`);
    const status = offer.getByTestId('contact-status');
    await expect(status).toContainText('Se abrió WhatsApp');
    await expect(status).not.toContainText(/enviad|recibid/i);
    expect(hits).toHaveLength(1);

    // mailto: hands over to the mail app, which the test browser has none of.
    await links
      .nth(1)
      .evaluate((node) =>
        node.addEventListener('click', (event) => event.preventDefault()),
      );
    await links.nth(1).click();
    await expect(status).toContainText('Se abrió tu aplicación de correo');
    await expect(status).not.toContainText(/enviad|recibid/i);
  });

  test('an anonymous visitor sees the same channels', async ({ page }) => {
    await page.goto('/');
    await runSearch(page, SEARCH.ionoseal);
    const offer = offerTitled(page, SEARCH.exactTitle);
    await openDetail(offer);
    await expect(offer.getByTestId('contact').getByRole('link')).toHaveText([
      'WhatsApp',
      'Correo',
      'Teléfono',
      'Página del producto',
    ]);
    // Anonymous visitors cannot report a match.
    await expect(
      offer.getByRole('button', { name: 'Reportar coincidencia' }),
    ).toHaveCount(0);
  });

  test('a supplier with a single channel lists only that one', async ({
    page,
  }) => {
    await signedInUser(page, 'onechannel');
    await page.goto(`/search?q=${SEARCH.ionoseal}`);
    const offer = offerTitled(page, SEARCH.lateTitle);
    await openDetail(offer);
    await expect(offer.getByTestId('contact').getByRole('link')).toHaveText([
      'Página del producto',
    ]);
  });
});

test.describe('HU-029 reportar una coincidencia desde una oferta', () => {
  test('a signed-in professional reports a classified offer', async ({
    page,
  }) => {
    await signedInUser(page, 'report');
    await page.goto(`/search?q=${SEARCH.ionoplus}`);
    const offer = offerTitled(page, 'Ionoplus Cemento B1 15 g');
    await offer.getByRole('button', { name: 'Reportar coincidencia' }).click();
    const dialog = page.getByRole('dialog', {
      name: 'Reportar una coincidencia incorrecta',
    });
    await dialog.getByLabel('Comentario (opcional)').fill('El tono no es B1');
    await dialog.getByRole('button', { name: 'Enviar reporte' }).click();
    await expect(
      dialog.getByText('Gracias, revisaremos esta coincidencia'),
    ).toBeVisible();
  });

  test('unclassified offers and alternatives have no report button', async ({
    page,
  }) => {
    await signedInUser(page, 'noreport');
    await page.goto(`/search?q=${encodeURIComponent(SEARCH.ionosealCode)}`);
    const decoy = page.locator('article[data-testid="unclassified"]:visible');
    await expect(decoy).toBeVisible();
    await expect(
      decoy.getByRole('button', { name: 'Reportar coincidencia' }),
    ).toHaveCount(0);
    await page.goto(`/search?q=${SEARCH.ionoseal}`);
    await expect(
      shown(page, 'alternatives').getByRole('button', {
        name: 'Reportar coincidencia',
      }),
    ).toHaveCount(0);
  });
});
