import { expect, test, type Page } from '@playwright/test';
import {
  WEB_ORIGIN,
  createVerifiedUser,
  linkTo,
  newUser,
  relative,
  signedInUser,
  waitForMail,
} from './support/app';

const VALID_RUT = '12.345.678-5';

async function createClinic(page: Page, name: string, rut?: string) {
  await page.goto('/clinics/new');
  await page.getByLabel('Nombre de la clínica').fill(name);
  if (rut) await page.getByLabel('RUT (opcional)').fill(rut);
  await page.getByRole('button', { name: 'Crear clínica' }).click();
  await expect(page).toHaveURL(/\/clinics\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  return new URL(page.url()).pathname.split('/').pop() as string;
}

async function invite(
  page: Page,
  email: string,
  role: 'Miembro' | 'Administrador' = 'Miembro',
) {
  await page.getByLabel('Correo del invitado').fill(email);
  await page.getByLabel('Rol', { exact: true }).selectOption({ label: role });
  await page.getByRole('button', { name: 'Enviar invitación' }).click();
  await expect(page.getByText('Invitación enviada.')).toBeVisible();
}

async function invitationLink(email: string, notBefore = 0) {
  const mail = await waitForMail(email, /Te invitaron a la clínica/, {
    notBefore,
  });
  return relative(linkTo(mail, '/accept-invitation'));
}

function uniqueClinicName(label: string) {
  return `Clínica ${label} ${Math.random().toString(36).slice(2, 7)}`;
}

test.describe('HU-012 crear clínica', () => {
  test('creates a clinic with RUT validation and lists it as ADMIN', async ({
    page,
  }) => {
    await signedInUser(page, 'creator', 'Ana Directora');
    await page.goto('/clinics');
    await expect(
      page.getByText('Aún no perteneces a ninguna clínica.'),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Crear clínica' }).click();

    // Invalid inputs are reported per field and nothing is created.
    await page.getByLabel('Nombre de la clínica').fill('   ');
    await page.getByLabel('RUT (opcional)').fill('12.345.678-9');
    await page.getByRole('button', { name: 'Crear clínica' }).click();
    await expect(
      page.getByText('El nombre de la clínica es obligatorio'),
    ).toBeVisible();
    await expect(page.getByText('El RUT no es válido')).toBeVisible();
    await expect(page.getByLabel('Nombre de la clínica')).toBeFocused();

    const name = uniqueClinicName('Sonrisa');
    await page.getByLabel('Nombre de la clínica').fill(name);
    await page.getByLabel('RUT (opcional)').fill(VALID_RUT);
    await page.getByRole('button', { name: 'Crear clínica' }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.getByText('RUT 12345678-5')).toBeVisible();
    await expect(page.getByTestId('member-row')).toHaveCount(1);
    await expect(
      page.getByRole('heading', { name: 'Invitaciones', exact: true }),
    ).toBeVisible();

    await page.goto('/clinics');
    await expect(page.getByRole('link', { name })).toBeVisible();
    await expect(page.getByText('Administrador')).toBeVisible();
  });

  test('the RUT is optional', async ({ page }) => {
    await signedInUser(page, 'norut');
    await createClinic(page, uniqueClinicName('SinRut'));
  });

  test('a clinic of someone else looks like a missing one', async ({
    page,
    browser,
  }) => {
    await signedInUser(page, 'owner');
    const clinicId = await createClinic(page, uniqueClinicName('Privada'));

    const outsiderContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const outsider = await outsiderContext.newPage();
    const user = newUser('outsider');
    await createVerifiedUser(outsider, user);
    await outsider.request.post('/api/auth/login', {
      headers: { origin: WEB_ORIGIN },
      data: { email: user.email, password: user.password },
    });
    await outsider.goto(`/clinics/${clinicId}`);
    await expect(
      outsider.getByText('No encontramos esta clínica.'),
    ).toBeVisible();
    const members = await outsider.request.get(
      `/api/clinics/${clinicId}/members`,
    );
    const missing = await outsider.request.get(
      '/api/clinics/00000000-0000-4000-8000-000000000000/members',
    );
    expect(members.status()).toBe(404);
    expect(await members.json()).toEqual(await missing.json());
    await outsiderContext.close();
  });
});

test.describe('HU-012 editar clínica', () => {
  test('an ADMIN edits name and RUT, and can clear the RUT', async ({
    page,
  }) => {
    await signedInUser(page, 'editor', 'Ana Directora');
    const clinicId = await createClinic(
      page,
      uniqueClinicName('Editable'),
      VALID_RUT,
    );

    await page.getByRole('link', { name: 'Editar clínica' }).click();
    await expect(page).toHaveURL(new RegExp(`/clinics/${clinicId}/edit$`));
    // Cache Components keeps earlier pages mounted but hidden: use the visible form.
    const form = page.locator('form:visible');
    await expect(form.getByLabel('RUT (opcional)')).toHaveValue('12345678-5');

    // Invalid inputs: per-field errors, nothing saved.
    await form.getByLabel('Nombre de la clínica').fill('x'.repeat(121));
    await form.getByLabel('RUT (opcional)').fill('12.345.678-9');
    await form.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(
      page.getByText(
        'El nombre de la clínica no puede superar los 120 caracteres',
      ),
    ).toBeVisible();
    await expect(page.getByText('El RUT no es válido')).toBeVisible();
    await expect(form.getByLabel('Nombre de la clínica')).toBeFocused();

    // Valid: saved and persisted.
    const newName = uniqueClinicName('Renombrada');
    await form.getByLabel('Nombre de la clínica').fill(newName);
    await form.getByLabel('RUT (opcional)').fill('7.654.321-6');
    await form.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByText('Cambios guardados.')).toBeVisible();
    await page.reload();
    await expect(form.getByLabel('Nombre de la clínica')).toHaveValue(newName);
    await expect(form.getByLabel('RUT (opcional)')).toHaveValue('7654321-6');

    // Clearing the RUT works.
    await form.getByLabel('RUT (opcional)').fill('');
    await form.getByRole('button', { name: 'Guardar cambios' }).click();
    await expect(page.getByText('Cambios guardados.')).toBeVisible();
    await page.goto(`/clinics/${clinicId}`);
    await expect(
      page.getByRole('heading', { level: 1, name: newName }),
    ).toBeVisible();
    await expect(page.getByText(/^RUT /)).toHaveCount(0);
  });

  test('a MEMBER has no edit entry and the edit route is refused', async ({
    page,
    browser,
  }) => {
    await signedInUser(page, 'admin7', 'Ana Directora');
    const clinicId = await createClinic(page, uniqueClinicName('SoloAdmin'));
    const memberContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const memberPage = await memberContext.newPage();
    const member = newUser('editmember', 'Mario Miembro');
    await createVerifiedUser(memberPage, member);
    await memberPage.request.post('/api/auth/login', {
      headers: { origin: WEB_ORIGIN },
      data: { email: member.email, password: member.password },
    });
    await invite(page, member.email);
    await memberPage.goto(await invitationLink(member.email));
    await memberPage
      .getByRole('button', { name: 'Aceptar invitación' })
      .click();
    await expect(memberPage).toHaveURL(new RegExp(`/clinics/${clinicId}$`));

    await expect(
      memberPage.getByRole('link', { name: 'Editar clínica' }),
    ).toHaveCount(0);
    await memberPage.goto(`/clinics/${clinicId}/edit`);
    await expect(
      memberPage.getByText(
        'Esta acción requiere el rol de administrador de la clínica.',
      ),
    ).toBeVisible();
    await expect(memberPage.getByLabel('Nombre de la clínica')).toHaveCount(0);

    // The API is the authority: a direct PATCH is refused too.
    const patch = await memberPage.request.patch(`/api/clinics/${clinicId}`, {
      headers: { origin: WEB_ORIGIN },
      data: { name: 'Hackeada' },
    });
    expect(patch.status()).toBe(403);
    expect((await patch.json()).code).toBe('CLINIC_ADMIN_REQUIRED');
    await memberContext.close();
  });
});

test.describe('HU-013 invitaciones y HU-014 membresías', () => {
  test('invites a new professional, who signs up through the link and joins as a member', async ({
    page,
    browser,
  }) => {
    await signedInUser(page, 'admin', 'Ana Directora');
    const clinicName = uniqueClinicName('Invitaciones');
    const clinicId = await createClinic(page, clinicName);
    const guest = newUser('guest', 'Bruno Invitado');
    await invite(page, guest.email);
    await expect(page.getByTestId('invitation-row')).toContainText(guest.email);
    await expect(page.getByTestId('invitation-row')).toContainText('Pendiente');

    const guestContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const guestPage = await guestContext.newPage();
    const invitationRequests: string[] = [];
    guestPage.on('request', (request) => {
      if (/\/api\/clinics\/[^/]+\/invitations/.test(request.url()))
        invitationRequests.push(request.url());
    });

    // Anonymous visitor: sees what the link is for, then signs up.
    const link = await invitationLink(guest.email);
    await guestPage.goto(link);
    await expect(guestPage.getByText(clinicName)).toBeVisible();
    await expect(guestPage.getByText('como miembro')).toBeVisible();
    await guestPage.getByRole('link', { name: 'Crear cuenta' }).click();
    await expect(guestPage).toHaveURL(/\/sign-up\?next=/);
    await guestPage.getByLabel('Nombre').fill(guest.name);
    await guestPage.getByLabel('Correo electrónico').fill(guest.email);
    await guestPage
      .getByLabel('Tipo de cuenta')
      .selectOption({ label: 'Soy profesional' });
    await guestPage
      .getByLabel('Especialidad')
      .selectOption({ label: 'Periodoncia' });
    await guestPage
      .getByLabel('Contraseña', { exact: true })
      .fill(guest.password);
    await guestPage.getByRole('button', { name: 'Crear cuenta' }).click();
    await expect(
      guestPage.getByRole('heading', {
        name: 'Revisa tu correo para continuar',
      }),
    ).toBeVisible();

    const verification = await waitForMail(guest.email, /Confirma tu correo/);
    await guestPage.goto(relative(linkTo(verification, '/verify-email')));
    await expect(
      guestPage.getByRole('heading', { name: 'Correo verificado' }),
    ).toBeVisible();

    // Back to the invitation: sign in and return to it.
    await guestPage.goto(link);
    await guestPage.getByRole('link', { name: 'Iniciar sesión' }).click();
    await expect(guestPage).toHaveURL(/\/sign-in\?next=/);
    await guestPage.getByLabel('Correo electrónico').fill(guest.email);
    await guestPage.getByLabel('Contraseña').fill(guest.password);
    await guestPage.getByRole('button', { name: 'Ingresar' }).click();
    await expect(guestPage).toHaveURL(/\/accept-invitation\?token=/);
    await guestPage.getByRole('button', { name: 'Aceptar invitación' }).click();
    await expect(guestPage).toHaveURL(new RegExp(`/clinics/${clinicId}$`));

    // The member sees the allowed member fields and nothing administrative.
    await expect(
      guestPage.getByRole('heading', { level: 1, name: clinicName }),
    ).toBeVisible();
    await expect(guestPage.getByTestId('member-row')).toHaveCount(2);
    await expect(guestPage.getByText('Ana Directora')).toBeVisible();
    await expect(guestPage.getByText('Periodoncia')).toBeVisible();
    await expect(guestPage.getByRole('columnheader')).toHaveText([
      'Nombre',
      'Correo',
      'Especialidad',
      'Rol',
      'Ingreso',
    ]);
    await expect(
      guestPage.getByRole('heading', { name: 'Invitaciones', exact: true }),
    ).toHaveCount(0);
    await expect(
      guestPage.getByRole('button', { name: /^Quitar a/ }),
    ).toHaveCount(0);
    expect(invitationRequests).toEqual([]);
    const denied = await guestPage.request.get(
      `/api/clinics/${clinicId}/invitations`,
    );
    expect(denied.status()).toBe(403);
    expect((await denied.json()).code).toBe('CLINIC_ADMIN_REQUIRED');

    // The accepted invitation leaves the pending list.
    await page.reload();
    await expect(page.getByTestId('member-row')).toHaveCount(2);
    await expect(page.getByTestId('invitation-row')).toHaveCount(0);

    // The link is single-use.
    await guestPage.goto(link);
    await expect(
      guestPage.getByRole('heading', { name: 'La invitación no es válida' }),
    ).toBeVisible();
    await guestContext.close();
  });

  test('an ADMIN promotes, demotes and removes a member; the removed member loses access', async ({
    page,
    browser,
  }) => {
    await signedInUser(page, 'admin2', 'Ana Directora');
    const clinicId = await createClinic(page, uniqueClinicName('Roles'));

    const memberContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const memberPage = await memberContext.newPage();
    const member = newUser('member', 'Carla Miembro');
    await createVerifiedUser(memberPage, member);
    await memberPage.request.post('/api/auth/login', {
      headers: { origin: WEB_ORIGIN },
      data: { email: member.email, password: member.password },
    });

    await invite(page, member.email);
    await memberPage.goto(await invitationLink(member.email));
    await memberPage
      .getByRole('button', { name: 'Aceptar invitación' })
      .click();
    await expect(memberPage).toHaveURL(new RegExp(`/clinics/${clinicId}$`));
    await expect(
      memberPage.getByRole('heading', { name: 'Invitaciones', exact: true }),
    ).toHaveCount(0);

    // Promote: the member can now manage the clinic (roles are read per request).
    await page.reload();
    await page.getByLabel('Rol de Carla Miembro').selectOption('ADMIN');
    await expect(page.getByLabel('Rol de Carla Miembro')).toHaveValue('ADMIN');
    await memberPage.reload();
    await expect(
      memberPage.getByRole('heading', { name: 'Invitaciones', exact: true }),
    ).toBeVisible();

    // Demote again: administrative controls disappear on the next request.
    await page.getByLabel('Rol de Carla Miembro').selectOption('MEMBER');
    await expect(page.getByLabel('Rol de Carla Miembro')).toHaveValue('MEMBER');
    await memberPage.reload();
    await expect(
      memberPage.getByRole('heading', { name: 'Invitaciones', exact: true }),
    ).toHaveCount(0);

    // Remove: the member loses access but keeps their account.
    await page.getByRole('button', { name: 'Quitar a Carla Miembro' }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Quitar de la clínica' })
      .click();
    await expect(page.getByTestId('member-row')).toHaveCount(1);
    await memberPage.reload();
    await expect(
      memberPage.getByText('No encontramos esta clínica.'),
    ).toBeVisible();
    await memberPage.goto('/clinics');
    await expect(
      memberPage.getByText('Aún no perteneces a ninguna clínica.'),
    ).toBeVisible();
    await memberContext.close();
  });

  test('the last ADMIN cannot leave or demote themselves', async ({ page }) => {
    await signedInUser(page, 'lastadmin', 'Ana Directora');
    await createClinic(page, uniqueClinicName('UnicoAdmin'));

    await page.getByRole('button', { name: 'Salir de la clínica' }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Salir de la clínica' })
      .click();
    await expect(page.locator('[data-form-error]')).toContainText(
      'La clínica debe conservar al menos un administrador.',
    );
    await expect(page).toHaveURL(/\/clinics\/[0-9a-f-]{36}$/);

    await page.getByLabel('Rol de Ana Directora').selectOption('MEMBER');
    await expect(page.locator('[data-form-error]')).toContainText(
      'La clínica debe conservar al menos un administrador.',
    );
    await expect(page.getByLabel('Rol de Ana Directora')).toHaveValue('ADMIN');
  });

  test('a member can leave and needs a new invitation to come back', async ({
    page,
    browser,
  }) => {
    await signedInUser(page, 'admin3', 'Ana Directora');
    const clinicId = await createClinic(page, uniqueClinicName('Salir'));
    const memberContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const memberPage = await memberContext.newPage();
    const member = newUser('leaver', 'Diego Saliente');
    await createVerifiedUser(memberPage, member);
    await memberPage.request.post('/api/auth/login', {
      headers: { origin: WEB_ORIGIN },
      data: { email: member.email, password: member.password },
    });
    await invite(page, member.email);
    const link = await invitationLink(member.email);
    await memberPage.goto(link);
    await memberPage
      .getByRole('button', { name: 'Aceptar invitación' })
      .click();
    await expect(memberPage).toHaveURL(new RegExp(`/clinics/${clinicId}$`));

    await memberPage
      .getByRole('button', { name: 'Salir de la clínica' })
      .click();
    await memberPage
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Salir de la clínica' })
      .click();
    await expect(memberPage).toHaveURL(/\/clinics$/);
    await expect(
      memberPage.getByText('Aún no perteneces a ninguna clínica.'),
    ).toBeVisible();
    await memberPage.goto(`/clinics/${clinicId}`);
    await expect(
      memberPage.getByText('No encontramos esta clínica.'),
    ).toBeVisible();

    // The old link was consumed: coming back needs a new invitation.
    await memberPage.goto(link);
    await expect(
      memberPage.getByRole('heading', { name: 'La invitación no es válida' }),
    ).toBeVisible();
    await memberContext.close();
  });

  test('an invitation cannot be accepted with a different account', async ({
    page,
    browser,
  }) => {
    await signedInUser(page, 'admin4', 'Ana Directora');
    await createClinic(page, uniqueClinicName('Correo'));
    const invited = newUser('invited', 'Elena Invitada');
    await invite(page, invited.email);
    const link = await invitationLink(invited.email);

    const wrongContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const wrongPage = await wrongContext.newPage();
    const wrong = newUser('wrong', 'Fabio Equivocado');
    await createVerifiedUser(wrongPage, wrong);
    await wrongPage.request.post('/api/auth/login', {
      headers: { origin: WEB_ORIGIN },
      data: { email: wrong.email, password: wrong.password },
    });
    await wrongPage.goto(link);
    await wrongPage.getByRole('button', { name: 'Aceptar invitación' }).click();
    await expect(wrongPage.locator('[data-form-error]')).toContainText(
      'Esta invitación fue enviada a otro correo.',
    );
    await wrongPage.getByRole('button', { name: 'Rechazar' }).click();
    await expect(wrongPage.locator('[data-form-error]')).toContainText(
      'Esta invitación fue enviada a otro correo.',
    );

    // Still pending for the admin, and the wrong user is not a member.
    await page.reload();
    await expect(page.getByTestId('invitation-row')).toContainText('Pendiente');
    await expect(page.getByTestId('member-row')).toHaveCount(1);

    // The wrong user can switch account from the same screen.
    await wrongPage.getByRole('button', { name: 'Usar otra cuenta' }).click();
    await expect(
      wrongPage.getByRole('link', { name: 'Iniciar sesión' }),
    ).toBeVisible();
    await wrongContext.close();
  });

  test('the invited person can reject; the ADMIN sees it as rejected', async ({
    page,
    browser,
  }) => {
    await signedInUser(page, 'admin5', 'Ana Directora');
    await createClinic(page, uniqueClinicName('Rechazo'));
    const guestContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const guestPage = await guestContext.newPage();
    const guest = newUser('rejecter', 'Gabriela Rechaza');
    await createVerifiedUser(guestPage, guest);
    await guestPage.request.post('/api/auth/login', {
      headers: { origin: WEB_ORIGIN },
      data: { email: guest.email, password: guest.password },
    });
    await invite(page, guest.email);
    await guestPage.goto(await invitationLink(guest.email));
    await guestPage.getByRole('button', { name: 'Rechazar' }).click();
    await expect(
      guestPage.getByRole('heading', { name: 'Rechazaste la invitación' }),
    ).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('invitation-row')).toContainText('Rechazada');
    await expect(page.getByTestId('member-row')).toHaveCount(1);
    await guestContext.close();
  });

  test('resending replaces the link, revoking disables it, members cannot be invited twice', async ({
    page,
    browser,
  }) => {
    const admin = await signedInUser(page, 'admin6', 'Ana Directora');
    await createClinic(page, uniqueClinicName('Reenvio'));
    const guest = newUser('resend', 'Hugo Reenviado');
    await invite(page, guest.email);
    const firstLink = await invitationLink(guest.email);

    const resendAt = Date.now();
    await page
      .getByRole('button', { name: `Reenviar invitación a ${guest.email}` })
      .click();
    await expect(
      page.getByText(`Reenviamos la invitación a ${guest.email}`),
    ).toBeVisible();
    const secondLink = await invitationLink(guest.email, resendAt);
    expect(secondLink).not.toBe(firstLink);

    const guestContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const guestPage = await guestContext.newPage();
    await guestPage.goto(firstLink);
    await expect(
      guestPage.getByRole('heading', { name: 'La invitación no es válida' }),
    ).toBeVisible();
    await guestPage.goto(secondLink);
    await expect(
      guestPage.getByRole('heading', { name: 'Te invitaron a una clínica' }),
    ).toBeVisible();

    await page
      .getByRole('button', { name: `Revocar invitación a ${guest.email}` })
      .click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Revocar invitación' })
      .click();
    await expect(
      page.getByText(`Revocamos la invitación a ${guest.email}`),
    ).toBeVisible();
    await expect(page.getByTestId('invitation-row')).toHaveCount(0);
    await guestPage.goto(secondLink);
    await expect(
      guestPage.getByRole('heading', { name: 'La invitación no es válida' }),
    ).toBeVisible();
    await guestContext.close();

    // Already a member: rejected with a clear message.
    await page.getByLabel('Correo del invitado').fill(admin.email);
    await page.getByRole('button', { name: 'Enviar invitación' }).click();
    await expect(page.locator('[data-form-error]')).toContainText(
      'Ese correo ya pertenece a un miembro de la clínica.',
    );
  });

  test('a professional can belong to several clinics with independent roles', async ({
    page,
    browser,
  }) => {
    const first = await signedInUser(page, 'multi', 'Ines Multiple');
    await createClinic(page, uniqueClinicName('Propia'));

    const otherContext = await browser.newContext({ baseURL: WEB_ORIGIN });
    const otherPage = await otherContext.newPage();
    const other = newUser('otheradmin', 'Jorge Otro');
    await createVerifiedUser(otherPage, other);
    await otherPage.request.post('/api/auth/login', {
      headers: { origin: WEB_ORIGIN },
      data: { email: other.email, password: other.password },
    });
    const otherName = uniqueClinicName('Ajena');
    const otherClinicId = await createClinic(otherPage, otherName);
    await invite(otherPage, first.email);

    // The invited account is already signed in: it accepts directly.
    await page.goto(await invitationLink(first.email));
    await page.getByRole('button', { name: 'Aceptar invitación' }).click();
    await expect(page).toHaveURL(new RegExp(`/clinics/${otherClinicId}$`));
    // MEMBER there: no administrative controls.
    await expect(
      page.getByRole('heading', { name: 'Invitaciones', exact: true }),
    ).toHaveCount(0);

    await page.goto('/clinics');
    await expect(page.getByRole('listitem')).toHaveCount(2);
    await expect(page.getByText('Administrador')).toBeVisible();
    await expect(page.getByText('Miembro', { exact: true })).toBeVisible();
    await otherContext.close();
  });
});
