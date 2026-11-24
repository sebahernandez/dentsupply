import { signedInUser } from './support/app';
import { SEARCH } from './support/search-seed';
import { expect, runSearch, shown, test } from './support/search';

// HU-003: the private history. Every test owns its user, so each starts empty.

test.describe('HU-003 historial privado', () => {
  test('lists searches newest first with text, filters, date and result count', async ({
    page,
  }) => {
    await signedInUser(page, 'history');
    await page.goto('/search');
    await runSearch(page, SEARCH.ionoseal);
    await expect(shown(page, 'result-count')).toContainText('1 resultado');
    await runSearch(page, 'cemento');
    await expect(shown(page, 'result-count')).toContainText('29 resultados');
    await page
      .locator('form[aria-label="Filtros"]:visible')
      .getByLabel('Tono')
      .selectOption('B2');
    await expect(shown(page, 'result-count')).toContainText('2 resultados');

    await page
      .getByRole('navigation', { name: 'Principal' })
      .getByRole('link', { name: 'Historial' })
      .click();
    await expect(page).toHaveURL(/\/history$/);
    const entries = shown(page, 'history-entry');
    // "cemento" with its filter is a search of its own; the first page of
    // the unfiltered "cemento" was saved before it.
    await expect(entries).toHaveCount(3);
    await expect(entries.nth(0)).toContainText('cemento');
    await expect(entries.nth(0)).toContainText('2 resultados');
    await expect(entries.nth(0)).toContainText('Tono: B2');
    await expect(entries.nth(1)).toContainText('cemento');
    await expect(entries.nth(1)).toContainText('29 resultados');
    await expect(entries.nth(2)).toContainText(SEARCH.ionoseal);
    await expect(entries.nth(2)).toContainText('1 resultado');
    await expect(entries.nth(2)).toContainText(/\d{4}/);
  });

  test('paging or going back does not duplicate the history', async ({
    page,
  }) => {
    await signedInUser(page, 'nodup');
    await page.goto(`/search?q=${SEARCH.paged}`);
    await expect(shown(page, 'result-count')).toContainText('página 1 de 2');
    await page.getByRole('link', { name: 'Siguiente' }).click();
    await expect(shown(page, 'result-count')).toContainText('página 2 de 2');
    await page.goBack();
    await expect(shown(page, 'result-count')).toContainText('página 1 de 2');
    await page.goForward();
    await expect(shown(page, 'result-count')).toContainText('página 2 de 2');

    const history = await (
      await page.request.get('/api/search/history')
    ).json();
    expect(history.total).toBe(1);
  });

  test('repeating an entry runs it again as a new entry; one entry and all can be deleted', async ({
    page,
  }) => {
    await signedInUser(page, 'rerun');
    await page.goto(`/search?q=${SEARCH.ionoplus}`);
    await expect(shown(page, 'result-count')).toContainText('1 resultado');
    await page.goto('/history');
    const entries = shown(page, 'history-entry');
    await expect(entries).toHaveCount(1);

    await entries
      .first()
      .getByRole('button', { name: /Repetir/ })
      .click();
    await expect(page).toHaveURL(/\/search\?q=Ionoplus$/);
    await expect(shown(page, 'result-count')).toContainText('1 resultado');

    await page.goto('/history');
    await expect(entries).toHaveCount(2);

    // Delete one.
    await entries
      .first()
      .getByRole('button', { name: /Eliminar/ })
      .click();
    await expect(entries).toHaveCount(1);

    // Delete everything, after a confirmation.
    await page
      .getByRole('button', { name: 'Borrar todo el historial' })
      .click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('de forma definitiva');
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(entries).toHaveCount(1);
    await page
      .getByRole('button', { name: 'Borrar todo el historial' })
      .click();
    await page
      .getByRole('button', { name: 'Borrar todo', exact: true })
      .click();
    await expect(shown(page, 'history-empty')).toContainText(
      'Aún no tienes búsquedas en tu historial',
    );
    const history = await (
      await page.request.get('/api/search/history')
    ).json();
    expect(history.total).toBe(0);
  });

  test('nobody else sees my history', async ({ page, browser }) => {
    await signedInUser(page, 'owner');
    await page.goto(`/search?q=${SEARCH.ionoplus}`);
    await expect(shown(page, 'result-count')).toBeVisible();

    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signedInUser(otherPage, 'other');
    await otherPage.goto('/history');
    await expect(otherPage.getByTestId('history-empty')).toBeVisible();
    await other.close();
  });

  test('the history needs a session', async ({ page }) => {
    await page.goto('/history');
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fhistory$/);
  });
});
