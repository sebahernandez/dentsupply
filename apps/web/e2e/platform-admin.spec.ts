import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  WEB_ORIGIN,
  createVerifiedUser,
  newUser,
  signedInSupplier,
  signedInUser,
  type TestUser,
} from './support/app';
import {
  addSyncRun,
  createSupplierFor,
  grantPlatformAdmin,
  holdSource,
  shopifyAppRowText,
} from './support/db';
import { uniqueRut } from './support/rut';

// Slice 7f: the administration area (HU-030, HU-039, HU-040, HU-031) against
// the real API. Every test owns its users, suppliers and sources.

const suffix = () => Math.random().toString(36).slice(2, 8);

async function admin(
  page: Page,
  accountType: 'PROFESSIONAL' | 'SUPPLIER' = 'PROFESSIONAL',
): Promise<TestUser> {
  const user =
    accountType === 'SUPPLIER'
      ? await signedInSupplier(page, 'admin', 'Admin Proveedor')
      : await signedInUser(page, 'admin', 'Admin Plataforma');
  await grantPlatformAdmin(user.email);
  return user;
}

/** A SUPPLIER account (own context) that has sent a supplier request. */
async function requester(
  browser: Browser,
  legalName: string,
  rut = uniqueRut(),
) {
  const ctx = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'es-CL',
  });
  const page = await ctx.newPage();
  const user = newUser('requester', 'Marcela Solicitante');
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
      rut,
      website: 'https://insumos.example.cl',
      contactName: 'Marcela Solicitante',
      contactPhone: '+56 9 1234 5678',
      platform: 'SHOPIFY',
      message: 'Queremos publicar',
    },
  });
  expect(sent.status()).toBe(201);
  return { ctx, page, user, rut };
}

const card = (page: Page, legalName: string) =>
  page.getByTestId('staff-request').filter({ hasText: legalName });

const isoDay = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

test.describe('HU-039 y HU-030: solo el administrador de plataforma', () => {
  test('una cuenta sin el rol ve «no encontrada», no ve el enlace y el backend responde 404', async ({
    page,
  }) => {
    await signedInUser(page, 'not-admin', 'Camila Profesional');
    await page.goto('/clinics');
    await expect(
      page.getByRole('navigation', { name: 'Principal' }).getByRole('link', {
        name: 'Administración',
      }),
    ).toHaveCount(0);
    for (const path of [
      '/platform/supplier-requests',
      '/platform/suppliers',
      '/platform/sources',
    ]) {
      await page.goto(path);
      await expect(
        page.getByRole('heading', { name: 'Página no encontrada' }),
      ).toBeVisible();
      await expect(
        page.getByRole('navigation', { name: 'Administración' }),
      ).toHaveCount(0);
    }
    for (const path of [
      '/api/platform/supplier-requests',
      '/api/platform/suppliers',
      '/api/platform/sources',
    ]) {
      expect((await page.request.get(path)).status(), path).toBe(404);
    }
  });

  test('una cuenta de proveedor tampoco ve la administración', async ({
    page,
  }) => {
    await signedInSupplier(page, 'supplier-not-admin');
    await page.goto('/platform/sources');
    await expect(
      page.getByRole('heading', { name: 'Página no encontrada' }),
    ).toBeVisible();
    expect((await page.request.get('/api/platform/sources')).status()).toBe(
      404,
    );
  });

  test('el administrador ve el enlace y las tres secciones', async ({
    page,
  }) => {
    await admin(page);
    await page.goto('/clinics');
    await page
      .getByRole('navigation', { name: 'Principal' })
      .getByRole('link', { name: 'Administración' })
      .click();
    await expect(page).toHaveURL(/\/platform\/supplier-requests$/);
    const sections = page.getByRole('navigation', { name: 'Administración' });
    for (const label of ['Solicitudes', 'Proveedores', 'Fuentes']) {
      await expect(sections.getByRole('link', { name: label })).toBeVisible();
    }
  });
});

test.describe('HU-039 cola de solicitudes', () => {
  test('la cola va de la más antigua a la más reciente y aprobar crea el proveedor sin suscripción', async ({
    page,
    browser,
  }) => {
    await admin(page);
    const first = `Antigua ${suffix()} SpA`;
    const second = `Reciente ${suffix()} SpA`;
    const older = await requester(browser, first);
    const newer = await requester(browser, second);

    await page.goto('/platform/supplier-requests');
    await expect(card(page, second)).toBeVisible();
    const names = await page
      .getByTestId('staff-request')
      .locator('h2')
      .allTextContents();
    expect(names.indexOf(first)).toBeGreaterThanOrEqual(0);
    expect(names.indexOf(first)).toBeLessThan(names.indexOf(second));

    // Every data the requester sent is visible.
    const row = card(page, first);
    await expect(row).toContainText(older.rut);
    await expect(row).toContainText('https://insumos.example.cl');
    await expect(row).toContainText(older.user.email);
    await expect(row).toContainText('Queremos publicar');

    await row
      .getByRole('form', { name: `Aprobar solicitud de ${first}` })
      .getByLabel('Nota interna (opcional)')
      .fill('Verificada con el SII');
    await row
      .getByRole('form', { name: `Aprobar solicitud de ${first}` })
      .getByRole('button', { name: 'Aprobar solicitud' })
      .click();
    await expect(card(page, first)).toHaveCount(0);
    await expect(card(page, second)).toBeVisible();

    // Approved: listed, ASSOCIATE, no subscription; the requester is OWNER.
    await page.getByLabel('Estado').selectOption({ label: 'Aprobada' });
    await expect(card(page, first)).toContainText('Verificada con el SII');
    await page.goto('/platform/suppliers');
    const supplierRow = page
      .getByTestId('staff-supplier')
      .filter({ hasText: first });
    await expect(supplierRow).toContainText('Asociado');
    await expect(supplierRow).toContainText('Sin suscripción');
    await older.page.goto('/supplier');
    await expect(older.page.getByText(`${first} · Propietario`)).toBeVisible();
    await expect(older.page.getByTestId('subscription-state')).toContainText(
      'Sin suscripción vigente',
    );
    await older.ctx.close();
    await newer.ctx.close();
  });

  test('rechazar exige un motivo, que el solicitante ve; luego puede volver a solicitar', async ({
    page,
    browser,
  }) => {
    await admin(page);
    const legalName = `Rechazada ${suffix()} SpA`;
    const req = await requester(browser, legalName);
    await page.goto('/platform/supplier-requests');
    const form = card(page, legalName).getByRole('form', {
      name: `Rechazar solicitud de ${legalName}`,
    });
    await form.getByRole('button', { name: 'Rechazar solicitud' }).click();
    await expect(form).toContainText('El motivo es obligatorio');
    await expect(card(page, legalName)).toBeVisible();

    await form
      .getByLabel('Motivo del rechazo')
      .fill('No pudimos validar la empresa');
    await form.getByRole('button', { name: 'Rechazar solicitud' }).click();
    await expect(card(page, legalName)).toHaveCount(0);
    await page.getByLabel('Estado').selectOption({ label: 'Rechazada' });
    await expect(card(page, legalName)).toContainText(
      'No pudimos validar la empresa',
    );

    await req.page.goto('/supplier');
    await expect(req.page.getByTestId('rejection-reason')).toContainText(
      'No pudimos validar la empresa',
    );
    await expect(
      req.page.getByRole('button', { name: 'Enviar solicitud' }),
    ).toBeVisible();
    await req.ctx.close();
  });

  test('conflicto de interés y RUT aprobado en paralelo: el backend lo rechaza y se muestra el motivo', async ({
    page,
    browser,
  }) => {
    // A staff account that is also a supplier requester cannot decide its own request.
    await admin(page, 'SUPPLIER');
    const own = `Propia ${suffix()} SpA`;
    const sent = await page.request.post('/api/supplier-requests', {
      headers: { origin: WEB_ORIGIN },
      data: {
        legalName: own,
        rut: uniqueRut(),
        website: 'https://propia.example.cl',
        contactName: 'Admin Proveedor',
        contactPhone: '+56912345678',
        platform: 'NONE',
      },
    });
    expect(sent.status()).toBe(201);
    await page.goto('/platform/supplier-requests');
    const ownCard = card(page, own);
    await ownCard.getByRole('button', { name: 'Aprobar solicitud' }).click();
    await expect(ownCard.getByRole('alert')).toContainText(
      'No puedes decidir esta solicitud',
    );
    await expect(ownCard).toBeVisible();

    // Two pending requests with the same RUT: once the first is approved, the
    // second can no longer be.
    const rut = uniqueRut();
    const a = `Gemela A ${suffix()} SpA`;
    const b = `Gemela B ${suffix()} SpA`;
    const reqA = await requester(browser, a, rut);
    const reqB = await requester(browser, b, rut);
    await page.goto('/platform/supplier-requests');
    await card(page, a)
      .getByRole('button', { name: 'Aprobar solicitud' })
      .click();
    await expect(card(page, a)).toHaveCount(0);
    await card(page, b)
      .getByRole('button', { name: 'Aprobar solicitud' })
      .click();
    await expect(card(page, b).getByRole('alert')).toContainText(
      'Esta empresa ya está registrada en DentSupply',
    );
    await reqA.ctx.close();
    await reqB.ctx.close();
  });
});

test.describe('HU-040 períodos de suscripción', () => {
  test('registrar un período activa al proveedor; uno superpuesto o inválido se rechaza con su motivo', async ({
    page,
  }) => {
    await admin(page);
    const owner = await createOwnerlessSupplier(page);
    await page.goto('/platform/suppliers');
    await page
      .getByTestId('staff-supplier')
      .filter({ hasText: owner.name })
      .getByRole('link', { name: owner.name })
      .click();
    await expect(
      page.getByRole('heading', { level: 1, name: owner.name }),
    ).toBeVisible();
    await expect(page.getByTestId('staff-subscription-state')).toContainText(
      'Sin suscripción vigente',
    );

    const form = page.getByRole('form', {
      name: 'Registrar período de suscripción',
    });
    const fill = async (start: string, end: string, reference: string) => {
      await form.getByLabel('Inicio').fill(start);
      await form.getByLabel('Término').fill(end);
      await form.getByLabel('Referencia del pago').fill(reference);
      await form.getByRole('button', { name: 'Registrar período' }).click();
    };

    await fill(isoDay(-1), isoDay(30), 'PAGO-ADMIN-1');
    await expect(page.getByText('Período registrado.')).toBeVisible();
    await expect(page.getByTestId('staff-subscription-state')).toContainText(
      'Suscripción vigente hasta',
    );
    await expect(page.getByTestId('period-row')).toHaveCount(1);
    await expect(page.getByTestId('period-row')).toContainText('PAGO-ADMIN-1');

    // Overlap with the existing period.
    await fill(isoDay(10), isoDay(60), 'PAGO-ADMIN-2');
    await expect(form.getByRole('alert')).toContainText(
      'se superpone con otro período',
    );
    await expect(page.getByTestId('period-row')).toHaveCount(1);

    // Ends before it starts.
    await fill(isoDay(100), isoDay(90), 'PAGO-ADMIN-3');
    await expect(form.getByRole('alert')).toContainText(
      'posterior a la de inicio',
    );

    // A missing payment reference is a field error.
    await form.getByLabel('Referencia del pago').fill('');
    await form.getByLabel('Inicio').fill(isoDay(200));
    await form.getByLabel('Término').fill(isoDay(230));
    await form.getByRole('button', { name: 'Registrar período' }).click();
    await expect(form).toContainText('La referencia del pago es obligatoria');
  });
});

/** A SUPPLIER account with an approved supplier without periods. */
async function createOwnerlessSupplier(page: Page) {
  const context = page.context();
  const helper = await context.browser()!.newContext({ baseURL: WEB_ORIGIN });
  const helperPage = await helper.newPage();
  const user = await signedInSupplier(
    helperPage,
    'sub-owner',
    'Dueña Sin Plan',
  );
  const name = `Sin Plan ${suffix()} SpA`;
  await createSupplierFor(user.email, {
    name,
    rut: uniqueRut(),
    subscribed: false,
  });
  await helper.close();
  return { name, email: user.email };
}

test.describe('HU-031 aplicación de Shopify del proveedor', () => {
  test('el secreto es de solo escritura: nunca se muestra de vuelta ni sale de la API', async ({
    page,
  }) => {
    await admin(page);
    const owner = await createOwnerlessSupplier(page);
    await page.goto('/platform/suppliers');
    await page.getByRole('link', { name: owner.name }).click();
    const supplierId = (await supplierIdByName(page, owner.name)) as string;
    await expect(
      page.getByRole('heading', { level: 1, name: owner.name }),
    ).toBeVisible();

    await expect(page.getByText('Sin configurar')).toBeVisible();
    const form = page.getByRole('form', {
      name: 'Registrar aplicación de Shopify',
    });
    await expect(form.getByLabel('Client secret')).toHaveAttribute(
      'type',
      'password',
    );
    const secret = `secreto-${suffix()}-0123456789`;
    await form.getByLabel('Client ID').fill('cid-admin-e2e');
    await form.getByLabel('Client secret').fill('corto');
    await form.getByRole('button', { name: 'Guardar credenciales' }).click();
    await expect(form).toContainText('demasiado corto');

    await form.getByLabel('Client secret').fill(secret);
    await form.getByRole('button', { name: 'Guardar credenciales' }).click();
    await expect(page.getByText('Credenciales guardadas.')).toBeVisible();
    await expect(page.getByTestId('shopify-app-status')).toContainText(
      'cid-admin-e2e',
    );
    await expect(page.getByText('Configurada', { exact: true })).toBeVisible();

    // The secret is nowhere: not in the form, not in the page, not in the API.
    await expect(form.getByLabel('Client secret')).toHaveValue('');
    expect(await page.content()).not.toContain(secret);
    const status = await page.request.get(
      `/api/platform/suppliers/${supplierId}/shopify-app`,
    );
    expect(await status.text()).not.toContain(secret);
    expect(await shopifyAppRowText(supplierId)).not.toContain(secret);
    await page.reload();
    expect(await page.content()).not.toContain(secret);
  });
});

test.describe('HU-030 registro de fuentes', () => {
  test('registrar una fuente pública, activarla con su evidencia, pausarla y reanudarla con motivo', async ({
    page,
  }) => {
    await admin(page);
    const owner = await createOwnerlessSupplier(page);
    const domain = `e2e-${suffix()}.tienda-publica.cl`;
    const sourceName = `Sitio ${suffix()}`;

    await page.goto('/platform/sources');
    const register = page.getByRole('form', { name: 'Registrar una fuente' });
    await register.getByLabel('Proveedor').selectOption({ label: owner.name });
    await register.getByLabel('Nombre de la fuente').fill(sourceName);
    await register
      .getByLabel('Tipo de fuente')
      .selectOption({ label: 'Sitio público' });
    await register.getByLabel('Dominio').fill(`https://${domain}`);
    await register.getByRole('button', { name: 'Registrar fuente' }).click();
    const row = page
      .getByTestId('staff-source')
      .filter({ hasText: sourceName });
    await expect(row).toContainText(domain);
    await expect(row).toContainText('Pendiente de verificación');

    // The same public domain cannot be registered twice.
    await register.getByLabel('Proveedor').selectOption({ label: owner.name });
    await register.getByLabel('Nombre de la fuente').fill(`${sourceName} bis`);
    await register.getByLabel('Dominio').fill(`https://${domain}`);
    await register.getByRole('button', { name: 'Registrar fuente' }).click();
    await expect(register.getByRole('alert')).toContainText(
      'Ya existe una fuente pública para ese dominio.',
    );

    await row.getByRole('link', { name: sourceName }).click();
    await expect(page.getByTestId('source-status')).toHaveText(
      'Pendiente de verificación',
    );
    await expect(
      page.getByText('Aún no hay evidencia registrada.'),
    ).toBeVisible();

    // Activation needs evidence.
    const activate = page.getByRole('form', { name: 'Activar la fuente' });
    await activate.getByRole('button', { name: 'Activar fuente' }).click();
    await expect(activate).toContainText('La evidencia es obligatoria');
    await expect(page.getByTestId('source-status')).toHaveText(
      'Pendiente de verificación',
    );
    await activate
      .getByLabel('Base del permiso')
      .selectOption({ label: 'Permiso escrito del proveedor' });
    await activate
      .getByLabel('Evidencia')
      .fill('Correo del gerente del 1 de diciembre');
    await activate.getByRole('button', { name: 'Activar fuente' }).click();
    await expect(page.getByTestId('source-status')).toHaveText('Activa');
    await expect(page.getByTestId('evidence')).toContainText(
      'Permiso escrito del proveedor',
    );
    await expect(page.getByTestId('evidence')).toContainText('(vigente)');
    await expect(page.getByTestId('evidence')).toContainText(
      'Admin Plataforma',
    );

    // Pause and resume: both need a reason.
    const pause = page.getByRole('form', { name: 'Pausar la fuente' });
    await pause.getByRole('button', { name: 'Pausar fuente' }).click();
    await expect(pause).toContainText('El motivo es obligatorio');
    await pause
      .getByLabel('Motivo de la pausa')
      .fill('El sitio pidió detener la lectura');
    await pause.getByRole('button', { name: 'Pausar fuente' }).click();
    await expect(page.getByTestId('source-status')).toHaveText('En pausa');
    await expect(
      page.getByText('El sitio pidió detener la lectura'),
    ).toBeVisible();

    const resume = page.getByRole('form', { name: 'Reanudar la fuente' });
    await resume.getByRole('button', { name: 'Reanudar fuente' }).click();
    await expect(resume).toContainText('El motivo es obligatorio');
    await resume
      .getByLabel('Motivo de la reanudación')
      .fill('Autorizado de nuevo');
    await resume.getByRole('button', { name: 'Reanudar fuente' }).click();
    await expect(page.getByTestId('source-status')).toHaveText('Activa');
  });

  test('la lista de URLs valida el dominio, se guarda, y vacía vuelve al sitemap', async ({
    page,
  }) => {
    await admin(page);
    const owner = await createOwnerlessSupplier(page);
    const domain = `urls-${suffix()}.tienda-publica.cl`;
    const registered = await page.request.post('/api/platform/sources', {
      headers: { origin: WEB_ORIGIN },
      data: {
        supplierId: (await supplierIdByName(page, owner.name)) as string,
        name: `Sitio URLs ${suffix()}`,
        kind: 'PUBLIC',
        domain: `https://${domain}`,
      },
    });
    expect(registered.status()).toBe(201);
    const sourceId = (await registered.json()).source.id as string;

    await page.goto(`/platform/sources/${sourceId}`);
    const editor = page.getByRole('form', { name: 'Lista de URLs' });
    await expect(
      page.getByText('Sin lista: se usa el sitemap del sitio'),
    ).toBeVisible();

    // Another domain, and not https: the whole list is rejected.
    await editor
      .getByLabel('URLs de productos')
      .fill(`https://${domain}/p/1\nhttps://otro-sitio.example.cl/p/2`);
    await editor.getByRole('button', { name: 'Guardar lista' }).click();
    await expect(editor.getByRole('alert')).toContainText(
      'dominio exacto de la fuente',
    );
    await editor.getByLabel('URLs de productos').fill(`http://${domain}/p/1`);
    await editor.getByRole('button', { name: 'Guardar lista' }).click();
    await expect(editor.getByRole('alert')).toContainText('https');

    await editor
      .getByLabel('URLs de productos')
      .fill(`https://${domain}/p/1\n\n  https://${domain}/p/2  `);
    await editor.getByRole('button', { name: 'Guardar lista' }).click();
    await expect(page.getByText('Lista guardada: 2 URLs.')).toBeVisible();
    await expect(page.getByText('2 URLs', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('URLs de productos')).toHaveValue(
      `https://${domain}/p/1\nhttps://${domain}/p/2`,
    );

    await editor.getByLabel('URLs de productos').fill('');
    await editor.getByRole('button', { name: 'Guardar lista' }).click();
    await expect(
      page.getByText('Lista eliminada: se usará el sitemap.'),
    ).toBeVisible();
    await expect(
      page.getByText('Sin lista: se usa el sitemap del sitio'),
    ).toBeVisible();
  });

  test('el detalle muestra las ejecuciones recientes con sus conteos y la detención, nunca credenciales', async ({
    page,
  }) => {
    await admin(page);
    const owner = await createOwnerlessSupplier(page);
    const registered = await page.request.post('/api/platform/sources', {
      headers: { origin: WEB_ORIGIN },
      data: {
        supplierId: (await supplierIdByName(page, owner.name)) as string,
        name: `Sitio ejecuciones ${suffix()}`,
        kind: 'PUBLIC',
        domain: `https://runs-${suffix()}.tienda-publica.cl`,
      },
    });
    const sourceId = (await registered.json()).source.id as string;
    await addSyncRun(sourceId, { status: 'COMPLETED', created: 7 });
    await addSyncRun(sourceId, {
      status: 'PARTIAL',
      stopReason: 'ACCESS_CHALLENGE',
      created: 2,
    });
    await addSyncRun(sourceId, {
      status: 'FAILED',
      errorCode: 'SITE_UNREACHABLE',
    });
    await holdSource(sourceId);

    await page.goto(`/platform/sources/${sourceId}`);
    const runs = page.getByTestId('run-row');
    await expect(runs).toHaveCount(3);
    await expect(runs.filter({ hasText: '7 nuevas' })).toContainText(
      'Completa',
    );
    const stopped = runs.filter({ hasText: 'anti-robots' });
    await expect(stopped).toContainText('Parcial');
    await expect(stopped).toContainText('2 nuevas');
    await expect(
      runs.filter({ hasText: 'No se pudo conectar con la tienda' }),
    ).toContainText('Con error');
    await expect(runs.first()).toContainText('2'); // attempts
    await expect(page.getByText('No sincronizar antes de')).toBeVisible();
    await expect(page.getByText('Sin credenciales')).toBeVisible();
    expect(await page.content()).not.toMatch(/ciphertext|opaque-encrypted/i);
  });
});

/** Id of a supplier by its name, read from the staff list the page uses. */
async function supplierIdByName(
  page: Page,
  name: string,
): Promise<string | undefined> {
  const response = await page.request.get('/api/platform/suppliers');
  const { suppliers } = (await response.json()) as {
    suppliers: { id: string; name: string }[];
  };
  return suppliers.find((s) => s.name === name)?.id;
}
