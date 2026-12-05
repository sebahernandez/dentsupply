import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import {
  WEB_ORIGIN,
  createVerifiedUser,
  newUser,
  signedInSupplier,
  type TestUser,
} from './support/app';
import {
  addSupplierMembership,
  addSyncRun,
  createPrivateIntegration,
  createSupplierFor,
  expireSubscription,
  setSourceStatus,
  sourceState,
} from './support/db';
import { uniqueRut } from './support/rut';

// Task 10b: the supplier dashboards (HU-051..HU-055, HU-059) against the real
// API. Data the e2e database cannot hold (publications, weekly counters) is
// mocked at the network layer; everything else is real.

const suffix = () => Math.random().toString(36).slice(2, 8);

async function owner(
  page: Page,
  options: { subscribed?: boolean } = {},
): Promise<{ user: TestUser; supplierId: string; name: string }> {
  const user = await signedInSupplier(page, 'dash-owner', 'Olga Propietaria');
  const name = `Insumos ${suffix()} SpA`;
  const supplierId = await createSupplierFor(user.email, {
    name,
    rut: uniqueRut(),
    subscribed: options.subscribed ?? true,
  });
  return { user, supplierId, name };
}

/** A SUPPLIER account in its own browser context, member of `supplierId`. */
async function member(
  browser: Browser,
  supplierId: string,
  role: 'MANAGER' | 'VIEWER',
): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'es-CL',
  });
  const page = await ctx.newPage();
  const user = newUser(`dash-${role.toLowerCase()}`, 'Gabriela Miembro');
  await createVerifiedUser(page, user, undefined, 'SUPPLIER');
  const login = await page.request.post('/api/auth/login', {
    headers: { origin: WEB_ORIGIN },
    data: { email: user.email, password: user.password },
  });
  expect(login.status()).toBe(200);
  await addSupplierMembership(user.email, supplierId, role);
  return { ctx, page };
}

const nav = (page: Page) =>
  page.getByRole('navigation', { name: 'Panel del proveedor' });

const SECRET = 'opaque-encrypted-payload';

test.describe('HU-051 panel con resumen', () => {
  test('todos los roles ven el resumen, las fuentes con error y los accesos; solo el OWNER ve los miembros', async ({
    page,
    browser,
  }) => {
    const { supplierId } = await owner(page);
    const sourceId = await createPrivateIntegration(supplierId, {
      kind: 'SHOPIFY',
      name: 'Tienda con error',
      domain: `fallida-${suffix()}.myshopify.com`,
    });
    await addSyncRun(sourceId, {
      status: 'FAILED',
      errorCode: 'AUTH_REJECTED',
    });

    await page.goto('/supplier');
    // Sin sincronizar nada, los conteos están en cero: no se inventan.
    await expect(page.getByTestId('count-current')).toContainText('0');
    await expect(page.getByTestId('count-not-current')).toContainText('0');
    await expect(page.getByTestId('count-in-review')).toContainText('0');
    await expect(
      page.getByTestId('failed-sources').getByRole('link', {
        name: 'Tienda con error',
      }),
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Ver catálogo propio' }),
    ).toHaveAttribute('href', '/supplier/catalog');
    await expect(
      page.getByRole('link', { name: 'Ver analítica' }),
    ).toHaveAttribute('href', '/supplier/analytics');
    await expect(
      page.getByRole('link', { name: 'Gestionar miembros' }),
    ).toBeVisible();
    // Nunca ofrece pagar por posición ni muestra actividad de profesionales.
    await expect(page.locator('main')).not.toContainText(
      /posici[oó]n|ranking|patrocin|destacar|b[uú]squedas de|borradores/i,
    );

    for (const role of ['MANAGER', 'VIEWER'] as const) {
      const other = await member(browser, supplierId, role);
      await other.page.goto('/supplier');
      await expect(other.page.getByTestId('count-current')).toBeVisible();
      await expect(
        other.page.getByTestId('failed-sources').getByRole('link', {
          name: 'Tienda con error',
        }),
      ).toBeVisible();
      await expect(
        other.page.getByRole('link', { name: 'Gestionar miembros' }),
      ).toHaveCount(0);
      await expect(
        nav(other.page).getByRole('link', { name: 'Miembros' }),
      ).toHaveCount(0);
      await expect(
        nav(other.page).getByRole('link', { name: 'Auditoría' }),
      ).toHaveCount(0);
      await other.ctx.close();
    }
  });

  test('sin suscripción vigente solo se ve el estado de la suscripción y las secciones no abren', async ({
    page,
  }) => {
    const { supplierId } = await owner(page, { subscribed: true });
    await expireSubscription(supplierId);
    await page.goto('/supplier');
    await expect(page.getByTestId('subscription-state')).toContainText(
      'venció',
    );
    await expect(page.getByTestId('count-current')).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: 'Ver catálogo propio' }),
    ).toHaveCount(0);
    for (const path of [
      '/supplier/catalog',
      '/supplier/analytics',
      '/supplier/audit',
    ]) {
      await page.goto(path);
      await expect(page.getByTestId('subscription-state')).toBeVisible();
      await expect(page.getByRole('table')).toHaveCount(0);
    }
    // Y el backend las rechaza.
    for (const path of ['catalog', 'analytics', 'overview']) {
      const response = await page.request.get(
        `/api/suppliers/${supplierId}/${path}`,
      );
      expect(response.status(), path).toBe(403);
    }
  });
});

test.describe('HU-052 roles en la interfaz', () => {
  test('la suscripción es solo lectura: estado, períodos y vencimiento, sin renovar ni pagar', async ({
    page,
  }) => {
    await owner(page);
    await page.goto('/supplier/subscription');
    await expect(page.getByTestId('subscription-state')).toContainText(
      'Suscripción vigente hasta',
    );
    await expect(page.getByRole('cell', { name: 'PAGO-E2E' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: /renovar|pagar|comprar|contratar/i }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: /renovar|pagar|comprar|contratar/i }),
    ).toHaveCount(0);
  });

  test('un VIEWER solo lee: sin acciones en la integración, sin auditoría y con el 403 del backend', async ({
    page,
    browser,
  }) => {
    const { supplierId } = await owner(page);
    const sourceId = await createPrivateIntegration(supplierId, {
      kind: 'WOOCOMMERCE',
      name: 'Tienda Woo',
      domain: `woo-${suffix()}.example.cl`,
    });
    const viewer = await member(browser, supplierId, 'VIEWER');
    await viewer.page.goto(`/supplier/integrations/${sourceId}`);
    await expect(viewer.page.getByTestId('health')).toBeVisible();
    await expect(viewer.page.getByTestId('read-only')).toBeVisible();
    await expect(
      viewer.page.getByRole('button', {
        name: /Sincronizar|Reconectar|Desconectar/,
      }),
    ).toHaveCount(0);

    await viewer.page.goto('/supplier/audit');
    await expect(
      viewer.page.getByText('Tu rol no permite ver la auditoría.'),
    ).toBeVisible();
    const denied = await viewer.page.request.get(
      `/api/suppliers/${supplierId}/audit`,
    );
    expect(denied.status()).toBe(403);
    const sync = await viewer.page.request.post(
      `/api/suppliers/${supplierId}/integrations/${sourceId}/sync`,
      { headers: { origin: WEB_ORIGIN } },
    );
    expect(sync.status()).toBe(403);
    // Lectura sí: catálogo y analítica.
    await viewer.page.goto('/supplier/analytics');
    await expect(viewer.page.getByTestId('analytics-note')).toBeVisible();
    await viewer.ctx.close();
  });

  test('si el backend responde 403 al sincronizar, el MANAGER lo ve con un mensaje claro', async ({
    page,
    browser,
  }) => {
    const { supplierId } = await owner(page);
    const sourceId = await createPrivateIntegration(supplierId, {
      kind: 'SHOPIFY',
      name: 'Tienda',
      domain: `t-${suffix()}.myshopify.com`,
    });
    const manager = await member(browser, supplierId, 'MANAGER');
    // El rol cambió a VIEWER después de cargar la pantalla.
    await manager.page.route(
      '**/api/suppliers/*/integrations/*/sync',
      (route) =>
        route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 403,
            code: 'SUPPLIER_PERMISSION_DENIED',
            message: 'denied',
          }),
        }),
    );
    await manager.page.goto(`/supplier/integrations/${sourceId}`);
    await manager.page
      .getByRole('button', { name: 'Sincronizar ahora' })
      .click();
    await expect(
      manager.page.getByText('Tu rol en el proveedor no permite esta acción.'),
    ).toBeVisible();
    await manager.ctx.close();
  });
});

test.describe('HU-053 catálogo propio', () => {
  const item = (over: Record<string, unknown> = {}) => ({
    id: `p-${suffix()}`,
    title: 'Resina compuesta A2',
    code: 'RES-A2',
    brand: 'DentalPro',
    price: '12990',
    currency: 'CLP',
    taxStatus: 'INCLUDED',
    stock: { state: 'IN_STOCK', quantity: '42.000000', reported: null },
    source: { id: 's1', name: 'Tienda Shopify' },
    lastVerifiedAt: '2026-12-01T10:00:00.000Z',
    state: 'CURRENT',
    classification: 'LINKED',
    notes: { price: null, stock: null, classification: null },
    ...over,
  });

  test('lista paginada con filtros, datos faltantes sin inventar y errores por fuente', async ({
    page,
  }) => {
    const { supplierId } = await owner(page);
    const sourceId = await createPrivateIntegration(supplierId, {
      kind: 'SHOPIFY',
      name: 'Tienda Shopify',
      domain: `cat-${suffix()}.myshopify.com`,
    });
    await addSyncRun(sourceId, { status: 'PARTIAL' });
    const requests: URL[] = [];
    await page.route('**/api/suppliers/*/catalog*', (route) => {
      const url = new URL(route.request().url());
      requests.push(url);
      const pageNumber = Number(url.searchParams.get('page') ?? '1');
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          page: pageNumber,
          pageSize: 50,
          total: 120,
          totalPages: 3,
          items:
            pageNumber === 1
              ? [
                  item(),
                  item({
                    title: 'Producto sin datos',
                    code: null,
                    price: null,
                    currency: null,
                    taxStatus: 'UNKNOWN',
                    stock: { state: 'UNKNOWN', quantity: null, reported: null },
                    lastVerifiedAt: null,
                    state: 'IN_REVIEW',
                    classification: 'UNCLASSIFIED',
                  }),
                ]
              : [
                  item({
                    title: 'Producto de la página 2',
                    state: 'NOT_CURRENT',
                  }),
                ],
        }),
      });
    });
    await page.route('**/api/suppliers/*/sources/*/sync-errors', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          source: { id: sourceId, name: 'Tienda Shopify', kind: 'SHOPIFY' },
          lastSync: {
            runId: 'r1',
            status: 'PARTIAL',
            startedAt: '2026-12-01T10:00:00.000Z',
            finishedAt: '2026-12-01T10:02:00.000Z',
            durationMs: 120000,
            errorCode: null,
            errorCodes: { INVALID_PRICE: 2 },
            errorCount: 2,
            stopReason: null,
          },
          items: [
            { ref: 'gid://shopify/Product/101', code: 'INVALID_PRICE' },
            { ref: 'gid://shopify/Product/102', code: 'INVALID_PRICE' },
          ],
          itemsListed: 2,
        }),
      }),
    );

    await page.goto('/supplier/catalog');
    const rows = page.getByTestId('publication-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toContainText('12.990');
    await expect(rows.first()).toContainText('IVA incluido');
    await expect(rows.first()).toContainText('Con stock · 42 u.');
    await expect(rows.nth(1)).toContainText('Precio por consultar');
    await expect(rows.nth(1)).toContainText('Stock desconocido');
    await expect(rows.nth(1)).toContainText('sin clasificar');
    await expect(rows.nth(1)).toContainText('En revisión');
    await expect(page.getByTestId('page-info')).toContainText('Página 1 de 3');
    await expect(
      page.getByRole('button', { name: /editar|corregir/i }),
    ).toHaveCount(0);

    // Filtros: estado, fuente y búsqueda viajan al backend y vuelven a la página 1.
    const form = page.getByRole('form', { name: 'Filtros del catálogo' });
    await form.getByLabel('Estado').selectOption('NOT_CURRENT');
    await form.getByLabel('Fuente').selectOption({ label: 'Tienda Shopify' });
    await form.getByLabel('Buscar por título o código').fill('resina');
    await form.getByRole('button', { name: 'Filtrar' }).click();
    await expect
      .poll(() => requests.at(-1)?.searchParams.toString())
      .toBe(
        new URLSearchParams({
          page: '1',
          state: 'NOT_CURRENT',
          sourceId,
          q: 'resina',
        }).toString(),
      );

    // Paginación de a 50.
    await page.getByRole('button', { name: 'Siguiente' }).click();
    await expect(page.getByText('Producto de la página 2')).toBeVisible();
    expect(requests.at(-1)?.searchParams.get('page')).toBe('2');

    // Errores de la última sincronización de la fuente.
    await page
      .getByRole('button', { name: 'Ver errores de Tienda Shopify' })
      .click();
    await expect(page.getByTestId('error-count')).toHaveText('2');
    await expect(page.getByTestId('error-item')).toHaveCount(2);
    await expect(page.getByTestId('error-item').first()).toContainText(
      'gid://shopify/Product/101',
    );
    await expect(page.getByTestId('error-item').first()).toContainText(
      'INVALID_PRICE',
    );
  });

  test('un catálogo vacío muestra el estado vacío', async ({ page }) => {
    await owner(page);
    await page.goto('/supplier/catalog');
    await expect(page.getByTestId('catalog-empty')).toBeVisible();
    await expect(page.getByTestId('page-info')).toContainText('0 resultados');
  });
});

test.describe('HU-054 integraciones: salud, detalle y acciones', () => {
  test('la lista muestra una sola salud y el detalle no muestra secretos', async ({
    page,
  }) => {
    const { supplierId } = await owner(page);
    const healthy = await createPrivateIntegration(supplierId, {
      kind: 'SHOPIFY',
      name: 'Tienda al día',
      domain: `ok-${suffix()}.myshopify.com`,
    });
    const failing = await createPrivateIntegration(supplierId, {
      kind: 'WOOCOMMERCE',
      name: 'Tienda con error',
      domain: `err-${suffix()}.example.cl`,
    });
    await addSyncRun(failing, { status: 'FAILED', errorCode: 'AUTH_REJECTED' });
    const revoked = await createPrivateIntegration(supplierId, {
      kind: 'SHOPIFY',
      name: 'Tienda revocada',
      domain: `rev-${suffix()}.myshopify.com`,
    });
    await setSourceStatus(revoked, 'REVOKED');

    await page.goto('/supplier/integrations');
    const card = (name: string) =>
      page.getByTestId('source').filter({ hasText: name });
    await expect(card('Tienda al día').getByTestId('health')).toHaveText(
      'Saludable',
    );
    await expect(card('Tienda con error').getByTestId('health')).toHaveText(
      'Con error',
    );
    await expect(card('Tienda revocada').getByTestId('health')).toHaveText(
      'Requiere reconexión',
    );

    await card('Tienda al día')
      .getByRole('link', { name: /Ver detalle/ })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/supplier/integrations/${healthy}$`),
    );
    const details = page.getByTestId('integration-details');
    await expect(details).toContainText('Shopify');
    await expect(details).toContainText('myshopify.com');
    await expect(details).toContainText('Credenciales guardadas el');
    await expect(details).toContainText('Último webhook recibido');
    await expect(page.locator('main')).not.toContainText(SECRET);
    // Lo que muestra la API tampoco lleva secretos.
    const raw = await page.request.get(
      `/api/suppliers/${supplierId}/integrations/${healthy}`,
    );
    expect(JSON.stringify(await raw.json())).not.toContain(SECRET);
  });

  test('sincronizar ahora: la primera vez se encola y una segunda petición no crea otra', async ({
    page,
  }) => {
    const { supplierId } = await owner(page);
    const sourceId = await createPrivateIntegration(supplierId, {
      kind: 'WOOCOMMERCE',
      name: 'Tienda Woo',
      domain: `sync-${suffix()}.example.cl`,
    });
    await page.goto(`/supplier/integrations/${sourceId}`);
    await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
    await expect(page.getByText('Pedimos la sincronización')).toBeVisible();
    await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
    await expect(
      page.getByText('Ya había una sincronización pedida y en espera'),
    ).toBeVisible();
    expect((await sourceState(sourceId)).status).toBe('ACTIVE');
  });

  test('una sincronización manual en la última hora se rechaza indicando cuándo volver a pedirla', async ({
    page,
  }) => {
    const { supplierId } = await owner(page);
    const sourceId = await createPrivateIntegration(supplierId, {
      kind: 'WOOCOMMERCE',
      name: 'Tienda Woo',
      domain: `rate-${suffix()}.example.cl`,
    });
    await page.route('**/api/suppliers/*/integrations/*/sync', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 429,
          code: 'SYNC_RATE_LIMITED',
          message: 'limit',
          allowedAt: '2026-12-05T15:30:00.000Z',
        }),
      }),
    );
    await page.goto(`/supplier/integrations/${sourceId}`);
    await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
    await expect(
      page.getByRole('alert').filter({
        hasText: 'Podrás volver a pedirla desde el',
      }),
    ).toBeVisible();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Ya pediste' }),
    ).toContainText('2026');
  });

  test('si ya hay una sincronización en curso se muestra esa y no se crea otra', async ({
    page,
  }) => {
    const { supplierId } = await owner(page);
    const sourceId = await createPrivateIntegration(supplierId, {
      kind: 'SHOPIFY',
      name: 'Tienda',
      domain: `run-${suffix()}.myshopify.com`,
    });
    await page.route('**/api/suppliers/*/integrations/*/sync', (route) =>
      route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          outcome: 'ALREADY_RUNNING',
          runId: 'run-1',
          at: '2026-12-05T10:00:00.000Z',
        }),
      }),
    );
    await page.goto(`/supplier/integrations/${sourceId}`);
    await page.getByRole('button', { name: 'Sincronizar ahora' }).click();
    await expect(
      page.getByText(/Ya hay una sincronización en curso desde el/),
    ).toBeVisible();
  });

  test('reconectar una integración revocada inicia el flujo de autorización', async ({
    page,
  }) => {
    const { supplierId } = await owner(page);
    const sourceId = await createPrivateIntegration(supplierId, {
      kind: 'SHOPIFY',
      name: 'Tienda revocada',
      domain: `rc-${suffix()}.myshopify.com`,
    });
    await setSourceStatus(sourceId, 'REVOKED');
    await page.route('**/api/suppliers/*/integrations/*/reconnect', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authorizationUrl: `${WEB_ORIGIN}/supplier/integrations?shopify=connected`,
          expiresAt: '2026-12-05T12:00:00.000Z',
        }),
      }),
    );
    await page.goto(`/supplier/integrations/${sourceId}`);
    await expect(page.getByTestId('health')).toHaveText('Requiere reconexión');
    await expect(
      page.getByRole('button', { name: 'Sincronizar ahora' }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Reconectar' }).click();
    await expect(page).toHaveURL(
      /\/supplier\/integrations\?shopify=connected$/,
    );
    await expect(page.getByText(/Shopify conectada/)).toBeVisible();
  });

  test('desconectar desde el detalle elimina las credenciales y muestra cómo revocar en la tienda', async ({
    page,
  }) => {
    const { supplierId } = await owner(page);
    const sourceId = await createPrivateIntegration(supplierId, {
      kind: 'SHOPIFY',
      name: 'Tienda a desconectar',
      domain: `dc-${suffix()}.myshopify.com`,
    });
    await page.goto(`/supplier/integrations/${sourceId}`);
    await page
      .getByRole('button', { name: 'Desconectar Tienda a desconectar' })
      .click();
    await page.getByRole('button', { name: 'Sí, desconectar' }).click();
    await expect(page.getByTestId('disconnected-notice')).toContainText(
      'Shopify',
    );
    expect(await sourceState(sourceId)).toEqual({
      status: 'REVOKED',
      credentials: 0,
    });
    await expect(page.getByTestId('health')).toHaveText('Requiere reconexión');
  });
});

test.describe('HU-055 analítica agregada', () => {
  test('sin apariciones registradas: cada semana cerrada dice «menos de 5», la semana abierta «en curso» y se avisa que es anónima', async ({
    page,
  }) => {
    await owner(page);
    await page.goto('/supplier/analytics');
    await expect(page.getByTestId('analytics-note')).toContainText(
      'anónimos y agregados',
    );
    const weeks = page.getByTestId('total-week');
    await expect(weeks).toHaveCount(12);
    for (const week of await weeks.all()) {
      await expect(week).toContainText('menos de 5');
    }
    await expect(page.getByTestId('open-week')).toContainText('en curso');
    await expect(page.getByTestId('analytics-empty')).toBeVisible();
  });

  test('semanas sobre el umbral muestran número; bajo el umbral, incompletas y la abierta, no', async ({
    page,
  }) => {
    await owner(page);
    const weeks = [
      '2026-09-14',
      '2026-09-21',
      '2026-09-28',
      '2026-10-05',
      '2026-10-12',
      '2026-10-19',
      '2026-10-26',
      '2026-11-02',
      '2026-11-09',
      '2026-11-16',
      '2026-11-23',
      '2026-11-30',
    ];
    const figures = weeks.map((weekStart, index) =>
      index === 9
        ? { weekStart, status: 'BELOW_THRESHOLD' }
        : index === 10
          ? { weekStart, status: 'INCOMPLETE' }
          : { weekStart, status: 'OK', appearances: 20 + index },
    );
    await page.route('**/api/suppliers/*/analytics', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          weeks,
          openWeek: { weekStart: '2026-12-07', status: 'IN_PROGRESS' },
          total: figures,
          publications: [
            {
              publicationId: 'p1',
              title: 'Guantes de nitrilo',
              code: 'GN-1',
              weeks: figures,
            },
          ],
        }),
      }),
    );
    await page.goto('/supplier/analytics');
    const total = page.getByTestId('total-week');
    await expect(total.nth(0)).toContainText('20');
    await expect(total.nth(9)).toContainText('menos de 5');
    await expect(total.nth(10)).toContainText('datos incompletos');
    const row = page.getByTestId('analytics-publication');
    await expect(row).toContainText('Guantes de nitrilo');
    await expect(row).toContainText('menos de 5');
    await expect(row).toContainText('datos incompletos');
    await expect(row).toContainText('en curso');
    await expect(page.getByTestId('open-week')).toContainText('en curso');
    // Solo conteos: ni identidades ni clínicas en las tablas.
    await expect(page.getByRole('table')).not.toContainText(
      /clínica|usuario|@/i,
    );
    await expect(
      page.getByRole('columnheader', { name: 'Publicación' }),
    ).toBeVisible();
  });
});

test.describe('HU-059 auditoría del proveedor (OWNER)', () => {
  test('el OWNER ve los eventos reales de su proveedor, filtra por acción y no ve datos de otros', async ({
    page,
  }) => {
    const { supplierId } = await owner(page);
    const sourceId = await createPrivateIntegration(supplierId, {
      kind: 'WOOCOMMERCE',
      name: 'Tienda Woo',
      domain: `aud-${suffix()}.example.cl`,
    });
    // Un evento real del proveedor: la desconexión queda auditada.
    const disconnect = await page.request.post(
      `/api/suppliers/${supplierId}/sources/${sourceId}/disconnect`,
      { headers: { origin: WEB_ORIGIN } },
    );
    expect(disconnect.status()).toBe(200);

    await page.goto('/supplier/audit');
    await expect(
      nav(page).getByRole('link', { name: 'Auditoría' }),
    ).toBeVisible();
    const rows = page.getByTestId('audit-row');
    await expect(rows.first()).toContainText('Integración desconectada');
    await expect(rows.first()).toContainText('Olga Propietaria');
    await expect(page.locator('main')).not.toContainText(SECRET);

    const form = page.getByRole('form', { name: 'Filtros de la auditoría' });
    await form.getByLabel('Acción').fill('supplier.member.');
    await form.getByRole('button', { name: 'Filtrar' }).click();
    await expect(page.getByTestId('audit-empty')).toBeVisible();
    await form.getByRole('button', { name: 'Limpiar filtros' }).click();
    await expect(rows.first()).toContainText('Integración desconectada');
    await form.getByLabel('Objetivo').fill('source');
    await form.getByRole('button', { name: 'Filtrar' }).click();
    await expect(rows.first()).toContainText('source · ');
  });

  test('las acciones del staff aparecen como «Staff de DentSupply» y la lista se pagina de a 50', async ({
    page,
  }) => {
    await owner(page);
    const requests: URL[] = [];
    await page.route('**/api/suppliers/*/audit*', (route) => {
      const url = new URL(route.request().url());
      requests.push(url);
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          page: Number(url.searchParams.get('page') ?? '1'),
          pageSize: 50,
          total: 120,
          totalPages: 3,
          events: [
            {
              id: 'e1',
              at: '2026-12-01T10:00:00.000Z',
              action: 'source.paused',
              result: 'success',
              target: { type: 'source', id: 's1' },
              actor: { kind: 'STAFF', label: 'Staff de DentSupply' },
              metadata: { reason: 'permiso retirado' },
            },
          ],
        }),
      });
    });
    await page.goto('/supplier/audit');
    await expect(page.getByTestId('audit-row')).toContainText(
      'Staff de DentSupply',
    );
    await expect(page.getByTestId('audit-row')).toContainText('Fuente pausada');
    await page.getByRole('button', { name: 'Siguiente' }).click();
    await expect
      .poll(() => requests.at(-1)?.searchParams.get('page'))
      .toBe('2');
    const form = page.getByRole('form', { name: 'Filtros de la auditoría' });
    await form.getByLabel('Desde').fill('2026-11-01');
    await form.getByLabel('Hasta').fill('2026-11-30');
    await form.getByRole('button', { name: 'Filtrar' }).click();
    await expect
      .poll(() => requests.at(-1)?.searchParams.get('from'))
      .toBe('2026-11-01T00:00:00.000Z');
    expect(requests.at(-1)?.searchParams.get('to')).toBe(
      '2026-11-30T23:59:59.999Z',
    );
    expect(requests.at(-1)?.searchParams.get('page')).toBe('1');
  });
});
