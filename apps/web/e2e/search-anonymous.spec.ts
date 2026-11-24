import { SEARCH } from './support/search-seed';
import {
  PASSWORD,
  createVerifiedUser,
  newUser,
  signedInUser,
} from './support/app';
import { clearSpecialty } from './support/db';
import {
  expect,
  expectNoQuantityShown,
  expectNoStockQuantityInJson,
  offerTitled,
  runSearch,
  runSearchCapturing,
  shown,
  test,
} from './support/search';
import type { Page } from '@playwright/test';

// HU-001 anonymous trial and HU-002 continuity after sign-up.

async function exhaustQuota(page: Page) {
  await page.goto('/');
  await runSearch(page, SEARCH.ionoseal);
  await expect(shown(page, 'quota')).toHaveText(/Te queda 1 de 2/);
  await runSearch(page, SEARCH.ionoplus);
  await expect(shown(page, 'quota')).toHaveText(/Ya usaste tus 2/);
  await runSearch(page, SEARCH.paged);
  await expect(shown(page, 'quota-exhausted')).toBeVisible();
}

test.describe('HU-001 prueba anónima', () => {
  test('two searches work, the third is blocked with an invitation to sign up', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(shown(page, 'quota')).toHaveText(
      'Te quedan 2 de 2 búsquedas gratuitas.',
    );

    const body = await runSearchCapturing(page, SEARCH.ionoseal);
    expectNoStockQuantityInJson(body);
    await expect(page).toHaveURL(/\/search\?q=Ionoseal$/);
    // Visitors never see an exact quantity either (HU-035).
    await expectNoQuantityShown(offerTitled(page, SEARCH.exactTitle));
    await expect(shown(page, 'result-count')).toContainText('1 resultado');
    await expect(shown(page, 'quota')).toHaveText(
      'Te queda 1 de 2 búsquedas gratuitas.',
    );

    await runSearch(page, SEARCH.ionoplus);
    await expect(shown(page, 'result-count')).toContainText('1 resultado');
    await expect(shown(page, 'quota')).toHaveText(
      'Ya usaste tus 2 búsquedas gratuitas.',
    );

    await runSearch(page, SEARCH.paged);
    const invitation = shown(page, 'quota-exhausted');
    await expect(invitation).toBeVisible();
    await expect(invitation).toContainText(
      `Guardamos tu búsqueda «${SEARCH.paged}» durante 24 horas`,
    );
    await expect(
      invitation.getByRole('link', { name: 'Crear cuenta' }),
    ).toBeVisible();
    await expect(
      invitation.getByRole('link', { name: 'Iniciar sesión' }),
    ).toBeVisible();
    // The search did not run: no results at all.
    await expect(shown(page, 'result-count')).toHaveCount(0);
    await expect(shown(page, 'variant')).toHaveCount(0);
    await expect(shown(page, 'unclassified')).toHaveCount(0);
  });

  test('repeating a search that was already paid for still works when the quota is spent', async ({
    page,
  }) => {
    await exhaustQuota(page);
    await runSearch(page, SEARCH.ionoseal);
    await expect(shown(page, 'result-count')).toContainText('1 resultado');
    await expect(shown(page, 'quota-exhausted')).toHaveCount(0);
  });

  test('a query too short is explained and does not use the quota', async ({
    page,
  }) => {
    await page.goto('/');
    await runSearch(page, 'a');
    await expect(
      page.getByText('La consulta debe tener al menos 2 caracteres útiles'),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await expect(shown(page, 'quota')).toHaveText(/Te quedan 2 de 2/);
  });
});

test.describe('HU-002 continuidad tras el registro', () => {
  test('the pending query is offered after sign-in, never runs alone, and runs on accept', async ({
    page,
  }) => {
    await exhaustQuota(page);
    const user = newUser('pending');
    await createVerifiedUser(page, user);

    await page.goto('/sign-in?next=%2Fsearch');
    await page.getByLabel('Correo electrónico').fill(user.email);
    await page.getByLabel('Contraseña').fill(PASSWORD);
    await page.getByRole('button', { name: 'Ingresar' }).click();
    await expect(page).toHaveURL(/\/search$/);

    const banner = shown(page, 'pending-search');
    await expect(banner).toContainText(
      `Continuar con tu búsqueda «${SEARCH.paged}»`,
    );
    // Offered, not executed: no results and no history entry yet.
    await expect(shown(page, 'result-count')).toHaveCount(0);
    const before = await page.request.get('/api/search/history');
    expect((await before.json()).total).toBe(0);

    await banner
      .getByRole('button', { name: 'Continuar con la búsqueda' })
      .click();
    await expect(page).toHaveURL(/\/search\?q=Pagitest$/);
    await expect(shown(page, 'result-count')).toContainText(
      `${SEARCH.pagedTotal} resultados`,
    );
    await expect(shown(page, 'pending-search')).toHaveCount(0);

    // Saved in the private history, once.
    const after = await (await page.request.get('/api/search/history')).json();
    expect(after.total).toBe(1);
    expect(after.entries[0].queryText).toBe(SEARCH.paged);
    await page.goto('/history');
    await expect(shown(page, 'history-entry')).toHaveCount(1);
    await expect(shown(page, 'history-entry')).toContainText(SEARCH.paged);

    // Single use: it is not offered again.
    await page.goto('/clinics');
    await expect(page).toHaveURL(/\/clinics$/);
    await expect(shown(page, 'pending-search')).toHaveCount(0);
  });

  test('dismissing deletes the pending query for good', async ({ page }) => {
    await exhaustQuota(page);
    const user = await signedInUser(page, 'dismiss');
    await page.goto('/search');
    const banner = shown(page, 'pending-search');
    await expect(banner).toBeVisible();
    await banner.getByRole('button', { name: 'Descartar' }).click();
    await expect(shown(page, 'pending-search')).toHaveCount(0);

    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Buscar insumos' }),
    ).toBeVisible();
    await expect(shown(page, 'pending-search')).toHaveCount(0);
    const pending = await (
      await page.request.get('/api/search/pending')
    ).json();
    expect(pending.pending).toBeNull();
    expect(user.email).toContain('@');
  });

  test('with Google the offer comes after completing the specialty', async ({
    page,
  }) => {
    await exhaustQuota(page);
    // A Google-created account has no specialty yet (no Google in e2e).
    const user = await signedInUser(page, 'google-pending');
    await clearSpecialty(user.email);

    await page.goto('/complete-profile?next=%2Fsearch');
    await expect(shown(page, 'pending-search')).toHaveCount(0);
    await page
      .getByLabel('Tipo de cuenta')
      .selectOption({ label: 'Soy profesional' });
    await page
      .getByLabel('Especialidad')
      .selectOption({ label: 'Periodoncia' });
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(page).toHaveURL(/\/search$/);
    await expect(shown(page, 'pending-search')).toContainText(
      `Continuar con tu búsqueda «${SEARCH.paged}»`,
    );
  });

  test('a signed-in user with nothing pending sees no offer', async ({
    page,
  }) => {
    await signedInUser(page, 'nopending');
    await page.goto('/search');
    await expect(
      page.getByRole('heading', { name: 'Buscar insumos' }),
    ).toBeVisible();
    await expect(shown(page, 'pending-search')).toHaveCount(0);
  });
});
