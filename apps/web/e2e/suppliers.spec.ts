import { expect, test } from '@playwright/test';
import {
  WEB_ORIGIN,
  linkTo,
  newUser,
  relative,
  signInViaUi,
  signedInSupplier,
  signedInUser,
  waitForMail,
} from './support/app';
import {
  accountTypeOf,
  approveSupplierRequest,
  clearSpecialty,
  decideSupplierRequest,
} from './support/db';

// Slice 7a: account types (HU-007, HU-008) and the supplier request (HU-038).

async function verifyByEmail(
  page: import('@playwright/test').Page,
  email: string,
) {
  const mail = await waitForMail(email, /Confirma tu correo/);
  await page.goto(relative(linkTo(mail, '/verify-email')));
  await expect(
    page.getByRole('heading', { name: 'Correo verificado' }),
  ).toBeVisible();
}

async function fillRequest(
  page: import('@playwright/test').Page,
  overrides: Partial<Record<string, string>> = {},
) {
  const values = {
    'Razón social': 'Dental Insumos SpA',
    'RUT de la empresa': uniqueRut(),
    'Sitio web': 'https://insumos.example.cl',
    'Nombre de contacto': 'Marcela Proveedora',
    'Teléfono de contacto': '+56 9 1234 5678',
    ...overrides,
  };
  for (const [label, value] of Object.entries(values)) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }
  await page
    .getByLabel('Plataforma de tu tienda')
    .selectOption({ label: 'Shopify' });
}

/** A valid company RUT that is unique per call (módulo 11). */
function uniqueRut(): string {
  const body = String(70_000_000 + Math.floor(Math.random() * 9_000_000));
  let sum = 0;
  let weight = 2;
  for (let i = body.length - 1; i >= 0; i -= 1) {
    sum += Number(body[i]) * weight;
    weight = weight === 7 ? 2 : weight + 1;
  }
  const rest = 11 - (sum % 11);
  const digit = rest === 11 ? '0' : rest === 10 ? 'K' : String(rest);
  return `${body}-${digit}`;
}

test.describe('HU-007 tipo de cuenta en el registro', () => {
  test('Registro válido: un profesional elige especialidad y llega a sus clínicas', async ({
    page,
  }) => {
    const user = newUser('pro-signup', 'Camila Profesional');
    await page.goto('/sign-up');
    await page.getByLabel('Nombre').fill(user.name);
    await page.getByLabel('Correo electrónico').fill(user.email);
    await page
      .getByLabel('Tipo de cuenta')
      .selectOption({ label: 'Soy profesional' });
    await expect(page.getByLabel('Especialidad')).toBeVisible();
    // The specialty is required for a PROFESSIONAL.
    await page.getByLabel('Contraseña', { exact: true }).fill(user.password);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(page.getByText('Este campo es obligatorio')).toBeVisible();
    await page.getByLabel('Especialidad').selectOption({ label: 'Endodoncia' });
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(
      page.getByRole('heading', { name: 'Revisa tu correo para continuar' }),
    ).toBeVisible();
    await verifyByEmail(page, user.email);

    await signInViaUi(page, user);
    await expect(page).toHaveURL(/\/clinics$/);
    expect(await accountTypeOf(user.email)).toBe('PROFESSIONAL');
    const nav = page.getByRole('navigation', { name: 'Principal' });
    await expect(nav.getByRole('link', { name: 'Historial' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Clínicas' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Proveedor' })).toHaveCount(0);
  });

  test('Registro de proveedor: sin especialidad, llega a su área de proveedor', async ({
    page,
  }) => {
    const user = newUser('supplier-signup', 'Marcela Proveedora');
    await page.goto('/sign-up');
    await page.getByLabel('Nombre').fill(user.name);
    await page.getByLabel('Correo electrónico').fill(user.email);
    await page
      .getByLabel('Tipo de cuenta')
      .selectOption({ label: 'Soy proveedor' });
    // No specialty for a SUPPLIER.
    await expect(page.getByLabel('Especialidad')).toHaveCount(0);
    await page.getByLabel('Contraseña', { exact: true }).fill(user.password);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(
      page.getByRole('heading', { name: 'Revisa tu correo para continuar' }),
    ).toBeVisible();
    await verifyByEmail(page, user.email);

    await signInViaUi(page, user);
    await expect(page).toHaveURL(/\/supplier$/);
    expect(await accountTypeOf(user.email)).toBe('SUPPLIER');
    await expect(
      page.getByRole('heading', { name: 'Proveedor', exact: true }),
    ).toBeVisible();
  });
});

test.describe('HU-012 cuenta de proveedor', () => {
  test('un proveedor no ve el historial ni las clínicas y el backend lo rechaza', async ({
    page,
  }) => {
    await signedInSupplier(page, 'supplier-nav');
    await page.goto('/supplier');
    const nav = page.getByRole('navigation', { name: 'Principal' });
    await expect(nav.getByRole('link', { name: 'Proveedor' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Buscar' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Perfil' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Historial' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Clínicas' })).toHaveCount(0);

    // The UI bounces; the API is the authority.
    await page.goto('/clinics');
    await expect(page).toHaveURL(/\/supplier$/);
    await page.goto('/history');
    await expect(page).toHaveURL(/\/supplier$/);

    for (const path of ['/api/clinics', '/api/search/history']) {
      const response = await page.request.get(path);
      expect(response.status(), path).toBe(403);
      expect((await response.json()).code).toBe('ACCOUNT_TYPE_NOT_ALLOWED');
    }
    const create = await page.request.post('/api/clinics', {
      headers: { origin: WEB_ORIGIN },
      data: { name: 'Clínica de proveedor' },
    });
    expect(create.status()).toBe(403);
    expect((await create.json()).code).toBe('ACCOUNT_TYPE_NOT_ALLOWED');
  });

  test('un profesional no entra al área de proveedor', async ({ page }) => {
    await signedInUser(page, 'pro-no-supplier');
    await page.goto('/supplier');
    await expect(page).toHaveURL(/\/clinics$/);
    const response = await page.request.post('/api/supplier-requests', {
      headers: { origin: WEB_ORIGIN },
      data: {},
    });
    expect(response.status()).toBe(403);
    expect((await response.json()).code).toBe('ACCOUNT_TYPE_NOT_ALLOWED');
  });

  test('un proveedor busca sin guardar historial', async ({ page }) => {
    await signedInSupplier(page, 'supplier-search');
    const response = await page.request.post('/api/search', {
      headers: { origin: WEB_ORIGIN },
      data: { query: 'resina' },
    });
    expect(response.status()).toBe(200);
    expect((await response.json()).historyEntryId).toBeNull();
  });
});

test.describe('HU-008 Google: elegir el tipo de cuenta', () => {
  test('una cuenta de Google elige proveedor y no pide especialidad', async ({
    page,
  }) => {
    const user = await signedInUser(page, 'google-supplier');
    await clearSpecialty(user.email); // no type, no specialty: like a Google sign-up
    expect(await accountTypeOf(user.email)).toBeNull();

    await page.goto('/clinics');
    await expect(page).toHaveURL(/\/complete-profile/);
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(
      page.locator('p', { hasText: 'Selecciona el tipo de cuenta' }),
    ).toBeVisible();
    await page
      .getByLabel('Tipo de cuenta')
      .selectOption({ label: 'Soy proveedor' });
    await expect(page.getByLabel('Especialidad')).toHaveCount(0);
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(page).toHaveURL(/\/supplier$/);
    expect(await accountTypeOf(user.email)).toBe('SUPPLIER');
  });

  test('una cuenta de Google elige profesional y completa su especialidad', async ({
    page,
  }) => {
    const user = await signedInUser(page, 'google-professional');
    await clearSpecialty(user.email);

    await page.goto('/complete-profile');
    await page
      .getByLabel('Tipo de cuenta')
      .selectOption({ label: 'Soy profesional' });
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(
      page.locator('p', { hasText: 'Selecciona tu especialidad' }),
    ).toBeVisible();
    await page
      .getByLabel('Especialidad')
      .selectOption({ label: 'Periodoncia' });
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(page).toHaveURL(/\/clinics$/);
    expect(await accountTypeOf(user.email)).toBe('PROFESSIONAL');
  });

  test('Tipo de cuenta inmutable: el backend rechaza cambiarlo', async ({
    page,
  }) => {
    await signedInUser(page, 'immutable');
    const me = await (await page.request.get('/api/me')).json();
    const response = await page.request.put(
      `/api/users/${me.user.id}/profile`,
      {
        headers: { origin: WEB_ORIGIN },
        data: { accountType: 'SUPPLIER' },
      },
    );
    expect(response.status()).toBe(409);
    expect((await response.json()).code).toBe('ACCOUNT_TYPE_IMMUTABLE');
    await page.goto('/profile');
    await expect(page.getByTestId('account-type')).toContainText('Profesional');
  });
});

test.describe('HU-038 solicitud de proveedor', () => {
  test('Enviar solicitud y Datos inválidos: errores por campo, luego queda en revisión', async ({
    page,
  }) => {
    await signedInSupplier(page, 'request-submit');
    await page.goto('/supplier');
    await fillRequest(page, {
      'RUT de la empresa': '76.086.428-0', // wrong check digit
      'Sitio web': 'http://inseguro.example.cl',
    });
    await page.getByRole('button', { name: 'Enviar solicitud' }).click();
    await expect(page.getByText('El RUT no es válido')).toBeVisible();
    await expect(
      page.getByText('El sitio web debe ser una dirección https válida'),
    ).toBeVisible();

    await fillRequest(page, {
      'RUT de la empresa': uniqueRut(),
      'Sitio web': 'https://insumos.example.cl',
    });
    await page.getByRole('button', { name: 'Enviar solicitud' }).click();
    await expect(page.getByText('En revisión')).toBeVisible();
    await expect(page.getByText('Dental Insumos SpA')).toBeVisible();
    // No panel and no form while a request is open.
    await expect(
      page.getByRole('button', { name: 'Enviar solicitud' }),
    ).toHaveCount(0);

    // The API keeps one open request per account.
    const again = await page.request.post('/api/supplier-requests', {
      headers: { origin: WEB_ORIGIN },
      data: {
        legalName: 'Otra SpA',
        rut: uniqueRut(),
        website: 'https://otra.example.cl',
        contactName: 'Marcela',
        contactPhone: '+56912345678',
        platform: 'NONE',
      },
    });
    expect(again.status()).toBe(409);
    expect((await again.json()).code).toBe('REQUEST_ALREADY_OPEN');
  });

  test('Ver y cancelar la propia solicitud: cancelar permite enviar una nueva', async ({
    page,
  }) => {
    await signedInSupplier(page, 'request-cancel');
    await page.goto('/supplier');
    await fillRequest(page, { 'RUT de la empresa': uniqueRut() });
    await page.getByRole('button', { name: 'Enviar solicitud' }).click();
    await expect(page.getByText('En revisión')).toBeVisible();

    await page.getByRole('button', { name: 'Cancelar solicitud' }).click();
    await page.getByRole('button', { name: 'Sí, cancelar solicitud' }).click();
    await expect(
      page.getByText('La solicitud se canceló. Puedes enviar una nueva.'),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Enviar solicitud' }),
    ).toBeVisible();

    await fillRequest(page, { 'RUT de la empresa': uniqueRut() });
    await page.getByRole('button', { name: 'Enviar solicitud' }).click();
    await expect(page.getByText('En revisión')).toBeVisible();
  });

  test('una solicitud rechazada muestra el motivo y permite enviar otra', async ({
    page,
  }) => {
    const user = await signedInSupplier(page, 'request-rejected');
    await page.goto('/supplier');
    await fillRequest(page, { 'RUT de la empresa': uniqueRut() });
    await page.getByRole('button', { name: 'Enviar solicitud' }).click();
    await expect(page.getByText('En revisión')).toBeVisible();

    await decideSupplierRequest(
      user.email,
      'REJECTED',
      'No pudimos validar la empresa',
    );
    await page.reload();
    await expect(page.getByTestId('rejection-reason')).toContainText(
      'No pudimos validar la empresa',
    );
    await expect(
      page.getByRole('button', { name: 'Enviar solicitud' }),
    ).toBeVisible();
  });

  test('un proveedor aprobado sin suscripción ve su estado, y con suscripción vigente también', async ({
    page,
  }) => {
    const user = await signedInSupplier(page, 'request-approved');
    await page.goto('/supplier');
    await fillRequest(page, { 'RUT de la empresa': uniqueRut() });
    await page.getByRole('button', { name: 'Enviar solicitud' }).click();
    await expect(page.getByText('En revisión')).toBeVisible();

    await approveSupplierRequest(user.email, false);
    await page.reload();
    await expect(page.getByText('Dental Insumos SpA').first()).toBeVisible();
    await expect(page.getByText('Tu rol: Propietario.')).toBeVisible();
    await expect(page.getByTestId('subscription-state')).toContainText(
      'Sin suscripción vigente: el panel y las integraciones se activarán',
    );
    const mine = await (await page.request.get('/api/me/supplier')).json();
    const panel = await page.request.get(
      `/api/suppliers/${mine.supplier.id}/overview`,
    );
    expect(panel.status()).toBe(403);
    expect((await panel.json()).code).toBe('SUBSCRIPTION_REQUIRED');
    const status = await page.request.get(
      `/api/suppliers/${mine.supplier.id}/subscription`,
    );
    expect(status.status()).toBe(200);
  });

  test('con suscripción vigente el área muestra la vigencia', async ({
    page,
  }) => {
    const user = await signedInSupplier(page, 'request-subscribed');
    await page.goto('/supplier');
    await fillRequest(page, { 'RUT de la empresa': uniqueRut() });
    await page.getByRole('button', { name: 'Enviar solicitud' }).click();
    await expect(page.getByText('En revisión')).toBeVisible();
    await approveSupplierRequest(user.email, true);
    await page.reload();
    await expect(page.getByTestId('subscription-state')).toContainText(
      'Suscripción vigente hasta',
    );
  });
});

test.describe('HU-041 invitación a un proveedor', () => {
  test('una invitación inválida lo informa', async ({ page }) => {
    await page.goto('/accept-supplier-invitation?token=no-existe');
    await expect(
      page.getByRole('heading', { name: 'La invitación no es válida' }),
    ).toBeVisible();
  });
});
