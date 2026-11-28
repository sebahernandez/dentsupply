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
  linkTo,
  newUser,
  relative,
  signedInSupplier,
  waitForMail,
  type TestUser,
} from './support/app';
import {
  addSupplierMembership,
  addSyncRun,
  createPrivateIntegration,
  createSupplierFor,
  expireSubscription,
  grantPlatformAdmin,
  sourceState,
} from './support/db';
import { uniqueRut } from './support/rut';

// Slice 7f: the supplier panel (HU-040, HU-041) against the real API. Every
// test owns its users and its supplier, so none depends on another.

const suffix = () => Math.random().toString(36).slice(2, 8);
const INVITATION_MAIL = /Te invitaron al proveedor/;

async function owner(
  page: Page,
  options: { subscribed?: boolean } = {},
): Promise<{ user: TestUser; supplierId: string; name: string }> {
  const user = await signedInSupplier(page, 'panel-owner', 'Olga Propietaria');
  const name = `Insumos ${suffix()} SpA`;
  const supplierId = await createSupplierFor(user.email, {
    name,
    rut: uniqueRut(),
    subscribed: options.subscribed ?? true,
  });
  return { user, supplierId, name };
}

async function otherUser(
  browser: Browser,
  prefix: string,
  name: string,
  accountType: 'SUPPLIER' | 'PROFESSIONAL' = 'SUPPLIER',
): Promise<{ ctx: BrowserContext; page: Page; user: TestUser }> {
  const ctx = await browser.newContext({
    baseURL: WEB_ORIGIN,
    locale: 'es-CL',
  });
  const page = await ctx.newPage();
  const user = newUser(prefix, name);
  await createVerifiedUser(page, user, 'GENERAL_DENTISTRY', accountType);
  const login = await page.request.post('/api/auth/login', {
    headers: { origin: WEB_ORIGIN },
    data: { email: user.email, password: user.password },
  });
  expect(login.status()).toBe(200);
  return { ctx, page, user };
}

async function inviteViaUi(
  page: Page,
  email: string,
  role: 'OWNER' | 'MANAGER' | 'VIEWER',
) {
  await page.goto('/supplier/invitations');
  const form = page.getByRole('form', { name: 'Invitar a una persona' });
  await form.getByLabel('Correo electrónico').fill(email);
  await form.getByLabel('Rol', { exact: true }).selectOption({ value: role });
  await form.getByRole('button', { name: 'Enviar invitación' }).click();
  await expect(
    page.getByText('Si la dirección puede unirse, recibirá un enlace'),
  ).toBeVisible();
}

async function acceptInvitation(page: Page, email: string) {
  const mail = await waitForMail(email, INVITATION_MAIL);
  await page.goto(relative(linkTo(mail, '/accept-supplier-invitation')));
  await page.getByRole('button', { name: 'Aceptar invitación' }).click();
  await expect(page).toHaveURL(/\/supplier$/);
}

const nav = (page: Page) =>
  page.getByRole('navigation', { name: 'Panel del proveedor' });

test.describe('HU-040 y HU-041 panel del proveedor: roles', () => {
  test('el OWNER ve su panel y la suscripción, invita a un MANAGER y a un VIEWER, y cada rol ve lo suyo', async ({
    page,
    browser,
  }) => {
    const { supplierId, name } = await owner(page);
    await page.goto('/supplier');
    await expect(page.getByText(`${name} · Propietario`)).toBeVisible();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Resumen' }),
    ).toBeVisible();
    await expect(page.getByTestId('subscription-state')).toContainText(
      'Suscripción vigente hasta',
    );
    for (const label of [
      'Resumen',
      'Integraciones',
      'Miembros',
      'Invitaciones',
      'Suscripción',
    ]) {
      await expect(nav(page).getByRole('link', { name: label })).toBeVisible();
    }

    // Suscripción: estado, recordatorios y períodos con su referencia (OWNER).
    await nav(page).getByRole('link', { name: 'Suscripción' }).click();
    await expect(page.getByTestId('reminders')).toContainText('14 y 3 días');
    await expect(page.getByRole('cell', { name: 'PAGO-E2E' })).toBeVisible();

    // Invitar a un MANAGER; la acepta una cuenta de proveedor con ese correo.
    const manager = await otherUser(
      browser,
      'panel-manager',
      'Gabriela Gestora',
    );
    await inviteViaUi(page, manager.user.email, 'MANAGER');
    await expect(
      page
        .locator('[data-testid="invitation-row"]:visible')
        .filter({ hasText: manager.user.email }),
    ).toContainText('Pendiente');
    await acceptInvitation(manager.page, manager.user.email);

    // MANAGER: ve las integraciones y puede conectar, pero no miembros ni invitaciones.
    await expect(manager.page.getByText(`${name} · Gestor`)).toBeVisible();
    await expect(
      nav(manager.page).getByRole('link', { name: 'Integraciones' }),
    ).toBeVisible();
    await expect(
      nav(manager.page).getByRole('link', { name: 'Miembros' }),
    ).toHaveCount(0);
    await expect(
      nav(manager.page).getByRole('link', { name: 'Invitaciones' }),
    ).toHaveCount(0);
    await manager.page.goto('/supplier/integrations');
    await expect(
      manager.page.getByRole('form', { name: 'Conectar Shopify' }),
    ).toBeVisible();
    await manager.page.goto('/supplier/members');
    await expect(
      manager.page.getByText('Tu rol no permite gestionar miembros.'),
    ).toBeVisible();
    const denied = await manager.page.request.get(
      `/api/suppliers/${supplierId}/members`,
    );
    expect(denied.status()).toBe(403);
    expect((await denied.json()).code).toBe('SUPPLIER_PERMISSION_DENIED');

    // VIEWER: solo lectura, sin formularios de conexión ni de desconexión.
    const viewer = await otherUser(browser, 'panel-viewer', 'Víctor Lector');
    await inviteViaUi(page, viewer.user.email, 'VIEWER');
    await acceptInvitation(viewer.page, viewer.user.email);
    await expect(viewer.page.getByText(`${name} · Solo lectura`)).toBeVisible();
    await viewer.page.goto('/supplier/integrations');
    await expect(viewer.page.getByTestId('read-only')).toBeVisible();
    await expect(
      viewer.page.getByRole('form', { name: 'Conectar Shopify' }),
    ).toHaveCount(0);
    await expect(
      viewer.page.getByRole('form', { name: 'Conectar WooCommerce' }),
    ).toHaveCount(0);
    const connect = await viewer.page.request.post(
      `/api/suppliers/${supplierId}/integrations/shopify/connect`,
      {
        headers: { origin: WEB_ORIGIN },
        data: { shop: 'tienda.myshopify.com' },
      },
    );
    expect(connect.status()).toBe(403);

    // Una invitación aceptada deja de estar pendiente en la lista.
    await page.goto('/supplier/invitations');
    await expect(
      page
        .locator('[data-testid="invitation-row"]:visible')
        .filter({ hasText: manager.user.email }),
    ).toHaveCount(0);
    await manager.ctx.close();
    await viewer.ctx.close();
  });

  test('la invitación: una cuenta profesional y otra cuenta de proveedor reciben el mensaje correcto', async ({
    page,
    browser,
  }) => {
    await owner(page);
    const invited = newUser('panel-invited', 'Invitada Externa');
    await inviteViaUi(page, invited.email, 'VIEWER');
    // The invited address has no account yet: the link still works later.
    const mail = await waitForMail(invited.email, INVITATION_MAIL);
    const link = relative(linkTo(mail, '/accept-supplier-invitation'));

    const professional = await otherUser(
      browser,
      'panel-pro',
      'Camila Profesional',
      'PROFESSIONAL',
    );
    await professional.page.goto(link);
    await expect(
      professional.page.getByText(
        'Solo las cuentas de proveedor pueden unirse a un proveedor.',
      ),
    ).toBeVisible();
    await expect(
      professional.page.getByRole('button', { name: 'Aceptar invitación' }),
    ).toHaveCount(0);

    const wrong = await otherUser(browser, 'panel-wrong', 'Otra Proveedora');
    await wrong.page.goto(link);
    await wrong.page
      .getByRole('button', { name: 'Aceptar invitación' })
      .click();
    await expect(wrong.page.locator('[data-form-error]:visible')).toContainText(
      'Esta invitación fue enviada a otro correo',
    );
    await professional.ctx.close();
    await wrong.ctx.close();
  });

  test('Gestionar miembros: cambiar un rol, el último propietario no puede dejar de serlo y quitar aplica de inmediato', async ({
    page,
    browser,
  }) => {
    const { supplierId, user } = await owner(page);
    const member = await otherUser(browser, 'panel-member', 'Marta Miembro');
    await addSupplierMembership(member.user.email, supplierId, 'MANAGER');

    await page.goto('/supplier/members');
    const rows = page.getByTestId('member-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: user.email })).toContainText('Tú');

    // The only OWNER cannot give up the role.
    await page
      .getByLabel('Rol de Olga Propietaria')
      .selectOption({ label: 'Gestor' });
    await expect(page.locator('[data-form-error]:visible')).toContainText(
      'al menos un propietario',
    );
    await expect(page.getByLabel('Rol de Olga Propietaria')).toHaveValue(
      'OWNER',
    );

    // A role change applies from the member's next request.
    expect(
      (
        await member.page.request.get(`/api/suppliers/${supplierId}/sources`)
      ).status(),
    ).toBe(200);
    await page
      .getByLabel('Rol de Marta Miembro')
      .selectOption({ label: 'Solo lectura' });
    await expect(page.getByLabel('Rol de Marta Miembro')).toHaveValue('VIEWER');
    expect(
      (
        await member.page.request.post(
          `/api/suppliers/${supplierId}/integrations/shopify/connect`,
          {
            headers: { origin: WEB_ORIGIN },
            data: { shop: 'x.myshopify.com' },
          },
        )
      ).status(),
    ).toBe(403);

    // Removing a member: confirmation, then gone from the next request on.
    await page.getByRole('button', { name: 'Quitar a Marta Miembro' }).click();
    await page.getByRole('button', { name: 'Sí, quitar' }).click();
    await expect(rows).toHaveCount(1);
    expect(
      (
        await member.page.request.get(`/api/suppliers/${supplierId}/overview`)
      ).status(),
    ).toBe(404);
    await member.ctx.close();
  });

  test('Invitaciones: reenviar genera un enlace nuevo y revocar deja el enlace sin efecto', async ({
    page,
    browser,
  }) => {
    await owner(page);
    const guest = await otherUser(browser, 'panel-guest', 'Invitado Cambiante');
    await inviteViaUi(page, guest.user.email, 'VIEWER');
    const first = await waitForMail(guest.user.email, INVITATION_MAIL);
    const row = page
      .locator('[data-testid="invitation-row"]:visible')
      .filter({ hasText: guest.user.email });

    await row
      .getByRole('button', { name: `Reenviar a ${guest.user.email}` })
      .click();
    await expect(
      page.getByText('Reenviamos la invitación con un enlace nuevo.'),
    ).toBeVisible();
    const second = await waitForMail(guest.user.email, INVITATION_MAIL, {
      notBefore: Date.now() - 1000,
    });
    expect(linkTo(second, '/accept-supplier-invitation')).not.toBe(
      linkTo(first, '/accept-supplier-invitation'),
    );

    await row
      .getByRole('button', { name: `Revocar a ${guest.user.email}` })
      .click();
    await page.getByRole('button', { name: 'Sí, revocar' }).click();
    // A revoked invitation leaves the list of open ones.
    await expect(row).toHaveCount(0);

    await guest.page.goto(
      relative(linkTo(second, '/accept-supplier-invitation')),
    );
    await expect(
      guest.page.getByRole('heading', { name: 'La invitación no es válida' }),
    ).toBeVisible();
    await guest.ctx.close();
  });
});

test.describe('HU-031, HU-032 y HU-041 integraciones', () => {
  test('lista las fuentes con su estado, la última sincronización y por qué se detuvo, en español', async ({
    page,
  }) => {
    const { supplierId } = await owner(page);
    const shop = `e2e-${suffix()}.myshopify.com`;
    const shopify = await createPrivateIntegration(supplierId, {
      kind: 'SHOPIFY',
      name: 'Tienda Shopify E2E',
      domain: shop,
    });
    await page.goto('/supplier/integrations');
    const card = page
      .getByTestId('source')
      .filter({ hasText: 'Tienda Shopify E2E' });
    await expect(card).toContainText('Activa');
    await expect(card).toContainText(shop);
    await expect(card).toContainText('Aún no se ha sincronizado.');

    await addSyncRun(shopify, {
      status: 'PARTIAL',
      stopReason: 'ACCESS_HTTP_429',
    });
    await page.reload();
    await expect(card).toContainText('Última sincronización: parcial');
    await expect(card).toContainText(
      'El sitio pidió bajar el ritmo de solicitudes (429)',
    );

    await addSyncRun(shopify, { status: 'FAILED', errorCode: 'TOKEN_EXPIRED' });
    await page.reload();
    await expect(card).toContainText('Última sincronización: con error');
    await expect(card).toContainText('El acceso a la tienda venció');
  });

  test('conectar Shopify: sin la app configurada lo explica; con ella lleva a Shopify con solo lectura', async ({
    page,
    browser,
  }) => {
    const { supplierId } = await owner(page);
    const shop = `e2e-${suffix()}.myshopify.com`;
    const form = page.getByRole('form', { name: 'Conectar Shopify' });

    await page.goto('/supplier/integrations');
    await form
      .getByLabel('Dominio de tu tienda Shopify')
      .fill('no-es-shopify.example.com');
    await form.getByRole('button', { name: 'Conectar Shopify' }).click();
    await expect(form.getByRole('alert')).toContainText(
      'mitienda.myshopify.com',
    );

    await form.getByLabel('Dominio de tu tienda Shopify').fill(shop);
    await form.getByRole('button', { name: 'Conectar Shopify' }).click();
    await expect(form.getByRole('alert')).toContainText(
      'La aplicación de Shopify de tu empresa aún no está configurada',
    );

    // Staff registers the custom app of the supplier.
    const admin = await otherUser(
      browser,
      'panel-admin',
      'Admin Plataforma',
      'PROFESSIONAL',
    );
    await grantPlatformAdmin(admin.user.email);
    const saved = await admin.page.request.put(
      `/api/platform/suppliers/${supplierId}/shopify-app`,
      {
        headers: { origin: WEB_ORIGIN },
        data: {
          clientId: 'cid-e2e-123',
          clientSecret: 'secret-e2e-0123456789',
        },
      },
    );
    expect(saved.status()).toBe(200);
    await admin.ctx.close();

    await page.route('https://*.myshopify.com/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<h1>Shopify simulado</h1>',
      }),
    );
    await form.getByRole('button', { name: 'Conectar Shopify' }).click();
    await page.waitForURL(/myshopify\.com\/admin\/oauth\/authorize/);
    const authorize = new URL(page.url());
    expect(authorize.host).toBe(shop);
    expect(authorize.searchParams.get('client_id')).toBe('cid-e2e-123');
    expect(authorize.searchParams.get('state')?.length).toBeGreaterThan(20);
    // Only read scopes are requested.
    const scopes = (authorize.searchParams.get('scope') ?? '').split(',');
    expect(scopes.length).toBeGreaterThan(0);
    expect(scopes.every((scope) => scope.startsWith('read_'))).toBe(true);
  });

  test('conectar WooCommerce: avisa que es solo lectura y rechaza una dirección sin https', async ({
    page,
  }) => {
    await owner(page);
    await page.goto('/supplier/integrations');
    const form = page.getByRole('form', { name: 'Conectar WooCommerce' });
    await expect(
      page.getByText('Solo lectura', { exact: false }).first(),
    ).toBeVisible();
    await form
      .getByLabel('Dirección de tu tienda WooCommerce')
      .fill('http://tienda.example.cl');
    await form.getByRole('button', { name: 'Conectar WooCommerce' }).click();
    await expect(form.getByRole('alert')).toContainText(
      'La dirección de tu tienda no es válida',
    );
  });

  test('el resultado de la conexión llega por la URL de retorno y solo se usa el código', async ({
    page,
  }) => {
    await owner(page);
    await page.goto('/supplier/integrations?shopify=connected');
    await expect(
      page.getByText('Shopify conectada.', { exact: false }),
    ).toBeVisible();

    await page.goto('/supplier/integrations?shopify=error&code=DENIED');
    await expect(page.getByTestId('connection-error')).toContainText(
      'No autorizaste el acceso en Shopify',
    );

    await page.goto(
      '/supplier/integrations?woocommerce=error&code=PERMISSION_EXCESSIVE&message=Visita%20http%3A%2F%2Fmalo.example',
    );
    const error = page.getByTestId('connection-error');
    await expect(error).toContainText('permisos de escritura');
    await expect(error).not.toContainText('malo.example');

    await page.goto('/supplier/integrations?woocommerce=connected');
    await expect(
      page.getByText('WooCommerce conectada.', { exact: false }),
    ).toBeVisible();
  });

  test('desconectar: confirmación con las instrucciones para revocar en la tienda, credenciales eliminadas de inmediato', async ({
    page,
  }) => {
    const { supplierId } = await owner(page);
    const shopify = await createPrivateIntegration(supplierId, {
      kind: 'SHOPIFY',
      name: 'Tienda Shopify E2E',
      domain: `e2e-${suffix()}.myshopify.com`,
    });
    const woo = await createPrivateIntegration(supplierId, {
      kind: 'WOOCOMMERCE',
      name: 'Tienda Woo E2E',
      domain: `woo-${suffix()}.example.cl`,
    });
    expect(await sourceState(shopify)).toEqual({
      status: 'ACTIVE',
      credentials: 1,
    });

    await page.goto('/supplier/integrations');
    await page
      .getByRole('button', { name: 'Desconectar Tienda Woo E2E' })
      .click();
    const wooDialog = page.getByRole('alertdialog');
    await expect(wooDialog).toContainText('Ajustes → Avanzado → API REST');
    await wooDialog.getByRole('button', { name: 'Cancelar' }).click();
    expect(await sourceState(woo)).toEqual({
      status: 'ACTIVE',
      credentials: 1,
    });

    await page
      .getByRole('button', { name: 'Desconectar Tienda Shopify E2E' })
      .click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText(
      'desinstala la aplicación de DentSupply',
    );
    await dialog.getByRole('button', { name: 'Sí, desconectar' }).click();
    const notice = page.getByTestId('disconnected-notice');
    await expect(notice).toContainText('eliminamos sus credenciales');
    await expect(notice).toContainText(
      'desinstala la aplicación de DentSupply',
    );
    await expect(
      page.getByTestId('source').filter({ hasText: 'Tienda Shopify E2E' }),
    ).toContainText('Desconectada');
    await expect(
      page.getByRole('button', { name: 'Desconectar Tienda Shopify E2E' }),
    ).toHaveCount(0);
    expect(await sourceState(shopify)).toEqual({
      status: 'REVOKED',
      credentials: 0,
    });
    // The other integration is untouched.
    expect(await sourceState(woo)).toEqual({
      status: 'ACTIVE',
      credentials: 1,
    });
  });

  test('suscripción vencida: solo se ve el estado, no se conecta, y aun así se puede desconectar', async ({
    page,
  }) => {
    const { supplierId } = await owner(page);
    const shopify = await createPrivateIntegration(supplierId, {
      kind: 'SHOPIFY',
      name: 'Tienda Shopify E2E',
      domain: `e2e-${suffix()}.myshopify.com`,
    });
    await expireSubscription(supplierId);

    await page.goto('/supplier');
    await expect(page.getByTestId('subscription-state')).toContainText(
      'Tu suscripción venció',
    );
    await expect(page.getByText('Datos de la empresa')).toHaveCount(0);

    await page.goto('/supplier/members');
    await expect(page.getByTestId('subscription-state')).toContainText(
      'venció',
    );

    await page.goto('/supplier/integrations');
    await expect(page.getByTestId('subscription-state')).toContainText(
      'venció',
    );
    await expect(
      page.getByRole('form', { name: 'Conectar Shopify' }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('form', { name: 'Conectar WooCommerce' }),
    ).toHaveCount(0);
    // The backend agrees: gated except the status and the disconnection.
    const gated = await page.request.get(
      `/api/suppliers/${supplierId}/sources`,
    );
    expect(gated.status()).toBe(403);
    expect((await gated.json()).code).toBe('SUBSCRIPTION_REQUIRED');
    expect(
      (
        await page.request.get(`/api/suppliers/${supplierId}/subscription`)
      ).status(),
    ).toBe(200);

    await page
      .getByRole('button', { name: 'Desconectar Tienda Shopify E2E' })
      .click();
    await page.getByRole('button', { name: 'Sí, desconectar' }).click();
    await expect(page.getByTestId('disconnected-notice')).toBeVisible();
    expect(await sourceState(shopify)).toEqual({
      status: 'REVOKED',
      credentials: 0,
    });
    await expect(page.getByTestId('source')).toHaveCount(0);
  });
});

test.describe('HU-041 acceso', () => {
  test('un profesional no entra al panel y un proveedor sin proveedor es llevado a su solicitud', async ({
    page,
    browser,
  }) => {
    await signedInSupplier(page, 'panel-none', 'Sin Proveedor');
    await page.goto('/supplier/integrations');
    await expect(
      page.getByText('Tu cuenta aún no pertenece a un proveedor aprobado.'),
    ).toBeVisible();
    await page
      .getByRole('link', { name: 'Ir a mi solicitud de proveedor' })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Proveedor', exact: true }),
    ).toBeVisible();

    const pro = await otherUser(
      browser,
      'panel-pro2',
      'Pro Panel',
      'PROFESSIONAL',
    );
    await pro.page.goto('/supplier/integrations');
    await expect(pro.page).toHaveURL(/\/clinics$/);
    await pro.ctx.close();
  });
});
