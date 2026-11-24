import { expect, test, type Page } from '@playwright/test';
import {
  NEW_PASSWORD,
  PASSWORD,
  WEB_ORIGIN,
  createVerifiedUser,
  linkTo,
  newUser,
  relative,
  signInViaUi,
  signedInUser,
  waitForMail,
} from './support/app';
import {
  clearSpecialty,
  linkGoogleIdentity,
  removePassword,
} from './support/db';

async function fillSignUp(
  page: Page,
  user: { name: string; email: string; password: string },
  specialtyLabel = 'Ortodoncia',
) {
  await page.getByLabel('Nombre').fill(user.name);
  await page.getByLabel('Correo electrónico').fill(user.email);
  await page
    .getByLabel('Tipo de cuenta')
    .selectOption({ label: 'Soy profesional' });
  await page.getByLabel('Especialidad').selectOption({ label: specialtyLabel });
  await page.getByLabel('Contraseña', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
}

test.describe('HU-007 registro y verificación', () => {
  test('sign up, verify by email link, sign in and edit the profile', async ({
    page,
  }) => {
    const user = newUser('signup', 'Camila Rojas');

    await page.goto('/sign-up');
    await fillSignUp(page, user);
    await expect(
      page.getByRole('heading', { name: 'Revisa tu correo para continuar' }),
    ).toBeVisible();

    const mail = await waitForMail(user.email, /Confirma tu correo/);
    await page.goto(relative(linkTo(mail, '/verify-email')));
    await expect(
      page.getByRole('heading', { name: 'Correo verificado' }),
    ).toBeVisible();

    await signInViaUi(page, user);
    await expect(page).toHaveURL(/\/clinics$/);

    await page.goto('/profile');
    await expect(page.getByLabel('Nombre')).toHaveValue('Camila Rojas');
    await expect(page.getByLabel('Especialidad')).toHaveValue('ORTHODONTICS');
    await page.getByLabel('Nombre').fill('Camila Rojas Soto');
    await page.getByLabel('Especialidad').selectOption({ label: 'Endodoncia' });
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByText('Cambios guardados.')).toBeVisible();

    await page.reload();
    await expect(page.getByLabel('Nombre')).toHaveValue('Camila Rojas Soto');
    await expect(page.getByLabel('Especialidad')).toHaveValue('ENDODONTICS');
  });

  test('sign up shows field errors from the API and keeps the form usable', async ({
    page,
  }) => {
    const user = newUser('invalid');
    await page.goto('/sign-up');
    await page.getByLabel('Correo electrónico').fill('no-es-un-correo');
    await page.getByLabel('Contraseña', { exact: true }).fill('corta');
    await page.getByRole('button', { name: 'Crear cuenta' }).click();

    await expect(page.getByText('El nombre es obligatorio')).toBeVisible();
    await expect(
      page.getByText('El email no tiene un formato válido'),
    ).toBeVisible();
    await expect(page.getByText('Este campo es obligatorio')).toBeVisible();
    await expect(
      page.getByText('La contraseña debe tener al menos 12 caracteres'),
    ).toBeVisible();
    // Focus moves to the first invalid field.
    await expect(page.getByLabel('Nombre')).toBeFocused();

    await page.getByLabel('Nombre').fill(user.name);
    await page.getByLabel('Correo electrónico').fill(user.email);
    await page
      .getByLabel('Tipo de cuenta')
      .selectOption({ label: 'Soy profesional' });
    await page.getByLabel('Especialidad').selectOption({ label: 'Otra' });
    await page.getByLabel('Contraseña', { exact: true }).fill(user.password);
    await page.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(
      page.getByRole('heading', { name: 'Revisa tu correo para continuar' }),
    ).toBeVisible();
  });

  test('registering an existing email gives the same generic answer', async ({
    page,
  }) => {
    const user = newUser('dup');
    await createVerifiedUser(page, user);
    await page.goto('/sign-up');
    await fillSignUp(page, user);
    await expect(
      page.getByRole('heading', { name: 'Revisa tu correo para continuar' }),
    ).toBeVisible();
  });

  test('unverified accounts cannot sign in and can resend the email', async ({
    page,
  }) => {
    const user = newUser('unverified');
    await page.goto('/sign-up');
    await fillSignUp(page, user);
    await waitForMail(user.email, /Confirma tu correo/);

    await signInViaUi(page, user);
    await expect(
      page.getByText('Debes verificar tu correo antes de ingresar.'),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/sign-in$/);

    const before = Date.now();
    await page
      .getByRole('button', { name: 'Reenviar correo de verificación' })
      .click();
    await expect(page.getByRole('status')).toContainText(
      'Revisa tu correo para continuar',
    );

    const resent = await waitForMail(user.email, /Confirma tu correo/, {
      notBefore: before,
    });
    await page.goto(relative(linkTo(resent, '/verify-email')));
    await expect(
      page.getByRole('heading', { name: 'Correo verificado' }),
    ).toBeVisible();
    await signInViaUi(page, user);
    await expect(page).toHaveURL(/\/clinics$/);
  });

  test('an invalid or used verification link offers a new one', async ({
    page,
  }) => {
    await page.goto('/verify-email?token=not-a-real-token');
    await expect(
      page.getByRole('heading', { name: 'El enlace no es válido' }),
    ).toBeVisible();

    const user = newUser('used');
    await page.goto('/sign-up');
    await fillSignUp(page, user);
    const mail = await waitForMail(user.email, /Confirma tu correo/);
    const link = relative(linkTo(mail, '/verify-email'));
    await page.goto(link);
    await expect(
      page.getByRole('heading', { name: 'Correo verificado' }),
    ).toBeVisible();

    // The link is single-use.
    await page.goto(link);
    await expect(
      page.getByRole('heading', { name: 'El enlace no es válido' }),
    ).toBeVisible();
    await page.getByLabel('Correo electrónico').fill(user.email);
    await page
      .getByRole('button', { name: 'Reenviar correo de verificación' })
      .click();
    await expect(page.getByRole('status')).toContainText(
      'Revisa tu correo para continuar',
    );
  });
});

test.describe('HU-009 sesiones', () => {
  test('anonymous visitors are sent to sign in and come back afterwards', async ({
    page,
  }) => {
    const user = newUser('gate');
    await createVerifiedUser(page, user);

    await page.goto('/profile');
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fprofile$/);
    await signInViaUi(page, user, '/sign-in?next=%2Fprofile');
    await expect(page).toHaveURL(/\/profile$/);
    await expect(
      page.getByRole('heading', { name: 'Mi perfil' }),
    ).toBeVisible();
  });

  test('wrong credentials show a generic error and an open redirect is ignored', async ({
    page,
  }) => {
    const user = newUser('wrong');
    await createVerifiedUser(page, user);
    await signInViaUi(page, {
      email: user.email,
      password: 'definitely wrong pass',
    });
    await expect(
      page.getByText('Email o contraseña incorrectos.'),
    ).toBeVisible();

    await signInViaUi(page, user, '/sign-in?next=https%3A%2F%2Fevil.example');
    await expect(page).toHaveURL(/\/clinics$/);
  });

  test('sign out ends the session', async ({ page }) => {
    await signedInUser(page, 'signout');
    await page.goto('/clinics');
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.goto('/clinics');
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fclinics$/);
  });

  test('lists sessions and revokes the other ones', async ({
    page,
    browser,
  }) => {
    const user = await signedInUser(page, 'sessions');

    const otherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const other = await otherContext.newPage();
    const login = await other.request.post('/api/auth/login', {
      headers: { origin: WEB_ORIGIN },
      data: { email: user.email, password: user.password },
    });
    expect(login.status()).toBe(200);

    await page.goto('/profile');
    await expect(page.getByTestId('session-row')).toHaveCount(2);
    await expect(page.getByText('Esta sesión')).toBeVisible();

    await page
      .getByRole('button', { name: 'Cerrar las demás sesiones' })
      .click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Cerrar las demás' })
      .click();
    await expect(page.getByText('Se cerró 1 sesión.')).toBeVisible();
    await expect(page.getByTestId('session-row')).toHaveCount(1);

    // The revoked session stops working on its next request.
    await other.goto('/profile');
    await expect(other).toHaveURL(/\/sign-in\?next=%2Fprofile$/);
    await otherContext.close();
  });

  test('revokes a single session', async ({ page, browser }) => {
    const user = await signedInUser(page, 'revokeone');
    const otherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const other = await otherContext.newPage();
    await other.request.post('/api/auth/login', {
      headers: { origin: WEB_ORIGIN },
      data: { email: user.email, password: user.password },
    });

    await page.goto('/profile');
    await expect(page.getByTestId('session-row')).toHaveCount(2);
    await page.getByRole('button', { name: /^Cerrar la sesión de/ }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Cerrar sesión' })
      .click();
    await expect(page.getByTestId('session-row')).toHaveCount(1);

    await other.goto('/profile');
    await expect(other).toHaveURL(/\/sign-in/);
    await otherContext.close();
  });
});

test.describe('HU-010 recuperación de contraseña', () => {
  test('reset keeps the link usable on policy errors, revokes sessions and is single-use', async ({
    page,
    browser,
  }) => {
    const user = await signedInUser(page, 'reset');
    const otherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const other = await otherContext.newPage();
    await other.request.post('/api/auth/login', {
      headers: { origin: WEB_ORIGIN },
      data: { email: user.email, password: user.password },
    });

    const resetPage = await browser.newPage({ baseURL: WEB_ORIGIN });
    await resetPage.goto('/forgot-password');
    await resetPage.getByLabel('Correo electrónico').fill(user.email);
    await resetPage.getByRole('button', { name: 'Enviar enlace' }).click();
    await expect(resetPage.getByRole('status')).toContainText(
      'Si existe una cuenta, recibirás un correo',
    );

    const mail = await waitForMail(user.email, /Restablece tu contraseña/);
    const link = relative(linkTo(mail, '/reset-password'));
    await resetPage.goto(link);

    // Policy error: the link stays usable.
    await resetPage.getByLabel('Nueva contraseña').fill('corta');
    await resetPage.getByRole('button', { name: 'Guardar contraseña' }).click();
    await expect(
      resetPage.getByText('La contraseña debe tener al menos 12 caracteres'),
    ).toBeVisible();

    await resetPage.getByLabel('Nueva contraseña').fill(NEW_PASSWORD);
    await resetPage.getByRole('button', { name: 'Guardar contraseña' }).click();
    await expect(
      resetPage.getByRole('heading', { name: 'Contraseña actualizada' }),
    ).toBeVisible();
    await waitForMail(user.email, /Tu contraseña de DentSupply fue cambiada/);

    // All previous sessions are gone.
    await page.goto('/profile');
    await expect(page).toHaveURL(/\/sign-in/);
    await other.goto('/profile');
    await expect(other).toHaveURL(/\/sign-in/);
    await otherContext.close();

    // The link cannot be reused.
    await resetPage.goto(link);
    await resetPage
      .getByLabel('Nueva contraseña')
      .fill('yet another passphrase 3');
    await resetPage.getByRole('button', { name: 'Guardar contraseña' }).click();
    await expect(
      resetPage.getByRole('heading', { name: 'El enlace no es válido' }),
    ).toBeVisible();
    await resetPage.close();

    // Old password no longer works, the new one does.
    await signInViaUi(page, { email: user.email, password: PASSWORD });
    await expect(
      page.getByText('Email o contraseña incorrectos.'),
    ).toBeVisible();
    await signInViaUi(page, { email: user.email, password: NEW_PASSWORD });
    await expect(page).toHaveURL(/\/clinics$/);
  });

  test('an altered reset link asks for a new one; unknown emails get the generic answer', async ({
    page,
  }) => {
    await page.goto('/reset-password?token=tampered');
    await page.getByLabel('Nueva contraseña').fill(NEW_PASSWORD);
    await page.getByRole('button', { name: 'Guardar contraseña' }).click();
    await expect(
      page.getByRole('heading', { name: 'El enlace no es válido' }),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Solicitar un enlace nuevo' }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);

    await page.getByLabel('Correo electrónico').fill(newUser('ghost').email);
    await page.getByRole('button', { name: 'Enviar enlace' }).click();
    await expect(page.getByRole('status')).toContainText(
      'Si existe una cuenta, recibirás un correo',
    );
  });
});

test.describe('HU-011 perfil', () => {
  test('changing the email needs the current password and a confirmation link', async ({
    page,
    browser,
  }) => {
    const user = await signedInUser(page, 'emailchange');
    const newEmail = newUser('newaddress').email;

    await page.goto('/profile');
    await page.getByLabel('Nuevo correo electrónico').fill(newEmail);
    await page.getByLabel('Contraseña actual').fill('wrong password here');
    await page
      .getByRole('button', { name: 'Solicitar cambio de correo' })
      .click();
    await expect(
      page.getByText('No pudimos confirmar tu identidad.'),
    ).toBeVisible();

    await page.getByLabel('Contraseña actual').fill(user.password);
    await page
      .getByRole('button', { name: 'Solicitar cambio de correo' })
      .click();
    await expect(
      page.getByText('Si la dirección nueva está disponible'),
    ).toBeVisible();

    // The old address is warned and stays valid until the new one is confirmed.
    await waitForMail(user.email, /Solicitud de cambio de correo/);
    const mail = await waitForMail(newEmail, /Confirma tu nuevo correo/);

    const confirmPage = await browser.newPage({ baseURL: WEB_ORIGIN });
    await confirmPage.goto(relative(linkTo(mail, '/confirm-email-change')));
    await expect(
      confirmPage.getByRole('heading', { name: 'Correo actualizado' }),
    ).toBeVisible();

    await signInViaUi(confirmPage, {
      email: user.email,
      password: user.password,
    });
    await expect(
      confirmPage.getByText('Email o contraseña incorrectos.'),
    ).toBeVisible();
    await signInViaUi(confirmPage, {
      email: newEmail,
      password: user.password,
    });
    await expect(confirmPage).toHaveURL(/\/clinics$/);

    // The single-use link is spent.
    await confirmPage.goto(relative(linkTo(mail, '/confirm-email-change')));
    await expect(
      confirmPage.getByRole('heading', { name: 'El enlace no es válido' }),
    ).toBeVisible();
    await confirmPage.close();
  });

  test('profile validation errors are shown per field', async ({ page }) => {
    await signedInUser(page, 'profilevalidation');
    await page.goto('/profile');
    await page.getByLabel('Nombre').fill('   ');
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByText('El nombre es obligatorio')).toBeVisible();
    await expect(page.getByLabel('Nombre')).toBeFocused();
  });

  test('a Google-only account creates a password through an email link', async ({
    page,
    browser,
  }) => {
    const user = await signedInUser(page, 'googleonly');
    await linkGoogleIdentity(user.email);
    await removePassword(user.email);

    await page.goto('/profile');
    await expect(
      page.getByText('Tu cuenta ingresa solo con Google.'),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Confirmar identidad con Google' }),
    ).toBeVisible();
    // Google is the only way in: the UI says so up front...
    await expect(
      page.getByText('Google es tu único método de acceso.'),
    ).toBeVisible();
    // ...and the API refuses the unlink.
    await page.getByRole('button', { name: 'Desvincular Google' }).click();
    await expect(
      page.getByText(
        'Google es tu único método de acceso. Primero crea una contraseña.',
      ),
    ).toBeVisible();

    // Without a password the email change needs a recent Google sign-in.
    await page.getByLabel('Nuevo correo electrónico').fill(newUser('x').email);
    await page
      .getByRole('button', { name: 'Solicitar cambio de correo' })
      .click();
    await expect(
      page.getByText('No pudimos confirmar tu identidad.'),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Crear contraseña' }).click();
    await expect(
      page.getByText('te enviamos un enlace de un solo uso'),
    ).toBeVisible();

    const mail = await waitForMail(user.email, /Crea una contraseña/);
    const linkPage = await browser.newPage({ baseURL: WEB_ORIGIN });
    await linkPage.goto(relative(linkTo(mail, '/reset-password')));
    await linkPage.getByLabel('Nueva contraseña').fill(NEW_PASSWORD);
    await linkPage.getByRole('button', { name: 'Guardar contraseña' }).click();
    await expect(
      linkPage.getByRole('heading', { name: 'Contraseña actualizada' }),
    ).toBeVisible();
    await signInViaUi(linkPage, { email: user.email, password: NEW_PASSWORD });
    await expect(linkPage).toHaveURL(/\/clinics$/);

    // With a password, Google can be unlinked.
    await linkPage.goto('/profile');
    await linkPage.getByRole('button', { name: 'Desvincular Google' }).click();
    await expect(
      linkPage.getByText('Google se desvinculó de tu cuenta.'),
    ).toBeVisible();
    await linkPage.close();
  });

  test('a Google-only account asking to recover its password gets a reminder email', async ({
    page,
  }) => {
    const user = await signedInUser(page, 'googlereminder');
    await removePassword(user.email);
    await page.goto('/forgot-password');
    await page.getByLabel('Correo electrónico').fill(user.email);
    await page.getByRole('button', { name: 'Enviar enlace' }).click();
    await expect(page.getByRole('status')).toContainText(
      'Si existe una cuenta, recibirás un correo',
    );
    await waitForMail(user.email, /ingresa con Google/);
  });
});

test.describe('HU-008 Google (sin Google configurado)', () => {
  test('the Google button is hidden when the API has no Google credentials', async ({
    page,
  }) => {
    const providers = page.waitForResponse('**/api/auth/providers');
    await page.goto('/sign-in');
    expect(await (await providers).json()).toEqual({ google: false });
    await expect(page.getByRole('button', { name: 'Ingresar' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Continuar con Google' }),
    ).toHaveCount(0);
  });

  test('Google errors returned by the API are explained on sign in', async ({
    page,
  }) => {
    await page.goto('/sign-in?error=account_not_linked');
    await expect(
      page.getByText(
        /Inicia sesión con tu método actual y vincula Google desde tu perfil/,
      ),
    ).toBeVisible();
    await page.goto('/sign-in?error=access_denied');
    await expect(
      page.getByText('Cancelaste el ingreso con Google.'),
    ).toBeVisible();
    await page.goto('/auth/error?error=something_else');
    await expect(
      page.getByRole('heading', { name: 'No pudimos completar el ingreso' }),
    ).toBeVisible();
  });

  test('an account without specialty must complete its profile first', async ({
    page,
  }) => {
    const user = await signedInUser(page, 'incomplete');
    await clearSpecialty(user.email);

    // The API answers PROFILE_INCOMPLETE; the UI routes to complete-profile.
    const clinics = await page.request.get('/api/clinics');
    expect(clinics.status()).toBe(403);
    expect((await clinics.json()).code).toBe('PROFILE_INCOMPLETE');

    await page.goto('/clinics');
    await expect(page).toHaveURL(/\/complete-profile\?next=%2Fclinics$/);
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(
      page.locator('p', { hasText: 'Selecciona el tipo de cuenta' }),
    ).toBeVisible();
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
  });
});
