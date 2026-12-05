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
  signedInUser,
  type TestUser,
} from './support/app';
import {
  addSyncRun,
  createPrivateIntegration,
  createSupplierFor,
  grantPlatformAdmin,
  sourceState,
} from './support/db';
import { uniqueRut } from './support/rut';

// Task 10b: the PLATFORM_ADMIN screens of HU-057 (requests), HU-058 (sources)
// and HU-059 (platform audit) against the real API.

const suffix = () => Math.random().toString(36).slice(2, 8);
const SECRET = 'opaque-encrypted-payload';

async function admin(page: Page, name = 'Admin Plataforma'): Promise<TestUser> {
  const user = await signedInUser(page, 'dash-admin', name);
  await grantPlatformAdmin(user.email);
  return user;
}

async function adminContext(
  browser: Browser,
  name: string,
): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'es-CL',
  });
  const page = await ctx.newPage();
  await admin(page, name);
  return { ctx, page };
}

async function requester(browser: Browser, legalName: string) {
  const ctx = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'es-CL',
  });
  const page = await ctx.newPage();
  const user = newUser('dash-requester', 'Marcela Solicitante');
  await createVerifiedUser(page, user, undefined, 'SUPPLIER');
  const login = await page.request.post('/api/auth/login', {
    headers: { origin: WEB_ORIGIN },
    data: { email: user.email, password: user.password },
  });
  expect(login.status()).toBe(200);
  const sent = await page.request.post('/api/supplier-requests', {
    headers: { origin: WEB_ORIGIN },
    data: {
      legalName,
      rut: uniqueRut(),
      website: 'https://insumos.example.cl',
      contactName: 'Marcela Solicitante',
      contactPhone: '+56 9 1234 5678',
      platform: 'SHOPIFY',
    },
  });
  expect(sent.status()).toBe(201);
  return { ctx, page };
}

const card = (page: Page, legalName: string) =>
  page.getByTestId('staff-request').filter({ hasText: legalName });

/** A supplier with one private integration, owned by an account of its own. */
async function sourceFixture(browser: Browser, name: string) {
  const ctx = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'es-CL',
  });
  const page = await ctx.newPage();
  const user = newUser('dash-src-owner', 'Olga Propietaria');
  await createVerifiedUser(page, user, undefined, 'SUPPLIER');
  const supplierId = await createSupplierFor(user.email, {
    name: `Insumos ${suffix()} SpA`,
    rut: uniqueRut(),
  });
  const sourceId = await createPrivateIntegration(supplierId, {
    kind: 'WOOCOMMERCE',
    name,
    domain: `fuente-${suffix()}.example.cl`,
  });
  await ctx.close();
  return { sourceId, supplierId };
}

test.describe('HU-057 solicitudes: quién decidió y conflictos', () => {
  test('el filtro de decididas muestra quién y cuándo; «Todas» deja las pendientes primero', async ({
    page,
    browser,
  }) => {
    await admin(page, 'Ana Administradora');
    const decided = `Decidida ${suffix()} SpA`;
    const open = `Abierta ${suffix()} SpA`;
    const a = await requester(browser, decided);
    const b = await requester(browser, open);

    await page.goto('/platform/supplier-requests');
    const form = card(page, decided).getByRole('form', {
      name: `Aprobar solicitud de ${decided}`,
    });
    await form.getByRole('button', { name: 'Aprobar solicitud' }).click();
    await expect(card(page, decided)).toHaveCount(0);

    await page.getByLabel('Estado').selectOption({ label: 'Aprobada' });
    await expect(card(page, decided)).toContainText(
      /Aprobada por Ana Administradora el /,
    );
    await expect(
      card(page, decided).getByRole('button', { name: 'Aprobar solicitud' }),
    ).toHaveCount(0);

    await page
      .getByLabel('Estado')
      .selectOption({ label: 'Todas (pendientes primero)' });
    await expect(card(page, open)).toBeVisible();
    const names = await page
      .getByTestId('staff-request')
      .locator('h2')
      .allTextContents();
    expect(names.indexOf(open)).toBeLessThan(names.indexOf(decided));
    await a.ctx.close();
    await b.ctx.close();
  });

  test('si otro administrador decide primero, la segunda decisión muestra «ya fue decidida» y no cambia nada', async ({
    page,
    browser,
  }) => {
    await admin(page, 'Primera Administradora');
    const second = await adminContext(browser, 'Segunda Administradora');
    const legalName = `Carrera ${suffix()} SpA`;
    const req = await requester(browser, legalName);

    // Both load the pending request.
    await page.goto('/platform/supplier-requests');
    await second.page.goto('/platform/supplier-requests');
    await expect(card(second.page, legalName)).toBeVisible();
    await expect(card(page, legalName)).toBeVisible();

    await card(page, legalName)
      .getByRole('button', { name: 'Aprobar solicitud' })
      .click();
    await expect(card(page, legalName)).toHaveCount(0);

    const loser = card(second.page, legalName);
    await loser.getByRole('button', { name: 'Aprobar solicitud' }).click();
    await expect(loser.getByRole('alert')).toContainText(
      'ya fue decidida por otro administrador',
    );
    // Rejecting after losing the race is refused the same way.
    const reject = loser.getByRole('form', {
      name: `Rechazar solicitud de ${legalName}`,
    });
    await reject.getByLabel('Motivo del rechazo').fill('Tarde');
    await reject.getByRole('button', { name: 'Rechazar solicitud' }).click();
    await expect(reject.getByRole('alert')).toContainText(
      'ya fue decidida por otro administrador',
    );

    await second.page.getByLabel('Estado').selectOption({ label: 'Aprobada' });
    await expect(card(second.page, legalName)).toContainText(
      'Aprobada por Primera Administradora',
    );
    await second.ctx.close();
    await req.ctx.close();
  });
});

test.describe('HU-058 fuentes: sincronizar, revocar e historial', () => {
  test('sincronizar ahora respeta el límite y revocar exige un motivo y quita las credenciales', async ({
    page,
    browser,
  }) => {
    await admin(page);
    const name = `Fuente ${suffix()}`;
    const { sourceId } = await sourceFixture(browser, name);
    await addSyncRun(sourceId, {
      status: 'FAILED',
      errorCode: 'AUTH_REJECTED',
    });

    await page.goto(`/platform/sources/${sourceId}`);
    // Historial: estado, duración, intentos y códigos; nunca secretos.
    const runs = page.getByTestId('run-row');
    await expect(runs).toHaveCount(1);
    await expect(runs.first()).toContainText('Con error');
    await expect(runs.first()).toContainText('La tienda rechazó el acceso');
    await expect(page.locator('main')).not.toContainText(SECRET);

    const sync = page.getByRole('form', { name: 'Sincronizar ahora' });
    await sync.getByRole('button', { name: 'Sincronizar ahora' }).click();
    await expect(sync).toContainText('El motivo es obligatorio');
    await sync
      .getByLabel('Motivo de la sincronización')
      .fill('Revisión manual');
    await sync.getByRole('button', { name: 'Sincronizar ahora' }).click();
    await expect(page.getByText('Pedimos la sincronización')).toBeVisible();
    // A second request while the first waits does not create another.
    await sync.getByLabel('Motivo de la sincronización').fill('Otra vez');
    await sync.getByRole('button', { name: 'Sincronizar ahora' }).click();
    await expect(
      page.getByText('Ya había una sincronización pedida y en espera'),
    ).toBeVisible();

    // Revocar: motivo obligatorio; la fuente queda desconectada y sin credenciales.
    const revoke = page.getByRole('form', { name: 'Revocar la fuente' });
    await revoke.getByRole('button', { name: 'Revocar fuente' }).click();
    await expect(revoke).toContainText('El motivo es obligatorio');
    expect(await sourceState(sourceId)).toEqual({
      status: 'ACTIVE',
      credentials: 1,
    });
    await revoke.getByLabel('Motivo de la revocación').fill('Permiso retirado');
    await revoke.getByRole('button', { name: 'Revocar fuente' }).click();
    await expect(page.getByTestId('source-status')).toHaveText('Desconectada');
    await expect(page.getByText('Permiso retirado')).toBeVisible();
    expect(await sourceState(sourceId)).toEqual({
      status: 'REVOKED',
      credentials: 0,
    });
    await expect(
      page.getByRole('form', { name: 'Revocar la fuente' }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('form', { name: 'Sincronizar ahora' }),
    ).toHaveCount(0);
    await expect(page.locator('main')).not.toContainText(SECRET);
  });

  test('si ya hay una ejecución en curso se muestra esa', async ({
    page,
    browser,
  }) => {
    await admin(page);
    const { sourceId } = await sourceFixture(browser, `Fuente ${suffix()}`);
    await page.route('**/api/platform/sources/*/sync', (route) =>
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
    await page.goto(`/platform/sources/${sourceId}`);
    const sync = page.getByRole('form', { name: 'Sincronizar ahora' });
    await sync.getByLabel('Motivo de la sincronización').fill('Revisión');
    await sync.getByRole('button', { name: 'Sincronizar ahora' }).click();
    await expect(
      page.getByText(/Ya hay una sincronización en curso desde el/),
    ).toBeVisible();
  });
});

test.describe('HU-058 límite de sincronización manual', () => {
  test('una sincronización manual reciente se rechaza indicando cuándo volver a pedirla', async ({
    page,
    browser,
  }) => {
    await admin(page);
    const { sourceId } = await sourceFixture(browser, `Fuente ${suffix()}`);
    await page.route('**/api/platform/sources/*/sync', (route) =>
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
    await page.goto(`/platform/sources/${sourceId}`);
    const sync = page.getByRole('form', { name: 'Sincronizar ahora' });
    await sync.getByLabel('Motivo de la sincronización').fill('Revisión');
    await sync.getByRole('button', { name: 'Sincronizar ahora' }).click();
    await expect(sync.getByRole('alert')).toContainText(
      'Podrás volver a pedirla desde el',
    );
  });
});

test.describe('HU-059 auditoría de plataforma', () => {
  test('el administrador ve las acciones sobre fuentes, las filtra y se pagina de a 50', async ({
    page,
    browser,
  }) => {
    await admin(page, 'Ana Administradora');
    const { sourceId } = await sourceFixture(browser, `Fuente ${suffix()}`);
    const revoked = await page.request.post(
      `/api/platform/sources/${sourceId}/revoke`,
      { headers: { origin: WEB_ORIGIN }, data: { reason: 'Permiso retirado' } },
    );
    expect(revoked.status()).toBe(200);

    await page.goto('/platform/audit');
    await expect(
      page
        .getByRole('navigation', { name: 'Administración' })
        .getByRole('link', {
          name: 'Auditoría',
        }),
    ).toBeVisible();
    const rows = page.getByTestId('audit-row');
    await expect(rows.first()).toBeVisible();
    await expect(page.getByTestId('page-info')).toContainText('Página 1 de');

    const form = page.getByRole('form', { name: 'Filtros de la auditoría' });
    await form.getByLabel('Acción').fill('source.revoked');
    await form.getByLabel('Objetivo').fill('source');
    await form.getByRole('button', { name: 'Filtrar' }).click();
    const revokedRow = rows.filter({ hasText: sourceId });
    await expect(revokedRow).toContainText('Fuente revocada');
    await expect(revokedRow).toContainText('Ana Administradora');
    await expect(page.locator('main')).not.toContainText(SECRET);
    await form.getByLabel('Acción').fill('no.existe.');
    await form.getByRole('button', { name: 'Filtrar' }).click();
    await expect(page.getByTestId('audit-empty')).toBeVisible();
  });

  test('la paginación pide la página siguiente', async ({ page }) => {
    await admin(page);
    const pages: string[] = [];
    await page.route('**/api/platform/audit*', (route) => {
      const url = new URL(route.request().url());
      pages.push(url.searchParams.get('page') ?? '1');
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          page: Number(url.searchParams.get('page') ?? '1'),
          pageSize: 50,
          total: 75,
          totalPages: 2,
          events: [],
        }),
      });
    });
    await page.goto('/platform/audit');
    await expect(page.getByTestId('page-info')).toContainText('Página 1 de 2');
    await page.getByRole('button', { name: 'Siguiente' }).click();
    await expect(page.getByTestId('page-info')).toContainText('Página 2 de 2');
    expect(pages).toEqual(['1', '2']);
  });

  test('quien no es administrador no ve el enlace ni la pantalla, y el backend responde 404', async ({
    page,
  }) => {
    await signedInUser(page, 'dash-not-admin', 'Camila Profesional');
    await page.goto('/platform/audit');
    await expect(
      page.getByRole('heading', { name: 'Página no encontrada' }),
    ).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'Administración' }),
    ).toHaveCount(0);
    expect((await page.request.get('/api/platform/audit')).status()).toBe(404);
  });
});
