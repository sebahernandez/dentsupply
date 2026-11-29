import { expect, test } from '@playwright/test';
import { signedInSupplier, signedInUser } from './support/app';
import {
  apiStatus,
  finishProcessing,
  seedList,
  setProgress,
} from './support/lists';
import { shown } from './support/search';

// HU-016 (upload), HU-017 (visible processing), HU-022 (my lists, privacy).
// The worker does not run here, so a freshly uploaded list stays UPLOADED and
// the states it would produce are written to the database (support/lists.ts).

const PASTED = '3 x guantes nitrilo M\nresina compuesta A2 - 2 jeringas';

test.describe('HU-016 carga', () => {
  test('pasted text is stored privately and the list shows its processing state', async ({
    page,
  }) => {
    await signedInUser(page, 'upload');
    await page.goto('/lists');
    await expect(page.getByTestId('lists-empty')).toBeVisible();

    await page.getByLabel('Pegar texto').check();
    await page.getByLabel('Texto de la lista').fill(PASTED);
    await page.getByRole('button', { name: 'Subir lista' }).click();

    await expect(page).toHaveURL(/\/lists\/[0-9a-f-]{36}$/);
    await expect(shown(page, 'processing-status')).toContainText(
      'Tu archivo está guardado y en cola',
    );
    // The default name of pasted text is "Lista del <fecha>".
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      /^Lista del \d{2}-\d{2}-\d{4}$/,
    );
    // The live region announces the status (HU-017).
    await expect(
      page.locator('[role="status"][aria-live="polite"]').first(),
    ).toBeVisible();

    // Back to "Mis listas" without a reload: the form is usable again.
    await page.getByRole('link', { name: '← Mis listas' }).click();
    await expect(page).toHaveURL(/\/lists$/);
    await expect(
      page.getByRole('button', { name: 'Subir lista' }),
    ).toBeEnabled();
    const rows = shown(page, 'list-row');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Recibida');
    await expect(rows.first()).toContainText('Texto pegado');
  });

  test('the owner can download the original through a signed link, and rename the list', async ({
    page,
  }) => {
    await signedInUser(page, 'download');
    await page.goto('/lists');
    await page.getByLabel('Pegar texto').check();
    await page
      .getByLabel('Nombre de la lista (opcional)')
      .fill('Pedido de prueba');
    await page.getByLabel('Texto de la lista').fill(PASTED);
    await page.getByRole('button', { name: 'Subir lista' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Pedido de prueba',
    );

    // Signed link, issued after checking the owner (5 minutes).
    const linkResponse = page.waitForResponse((r) =>
      /\/api\/lists\/[^/]+\/file$/.test(r.url()),
    );
    const download = page.waitForEvent('download');
    await page
      .getByRole('button', { name: 'Abrir el documento original' })
      .click();
    const link = (await (await linkResponse).json()) as {
      url: string;
      expiresAt: string;
    };
    const minutes = (new Date(link.expiresAt).getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(4);
    expect(minutes).toBeLessThanOrEqual(5.1);
    const file = await download;
    expect(file.suggestedFilename()).toBe('Pedido de prueba.txt');

    // Rename with the keyboard-reachable inline form.
    await page.getByRole('button', { name: /Renombrar la lista/ }).click();
    await page
      .getByRole('form', { name: 'Renombrar la lista' })
      .getByLabel('Nombre de la lista')
      .fill('Pedido renombrado');
    await page.getByRole('button', { name: 'Guardar nombre' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Pedido renombrado',
    );
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Pedido renombrado',
    );
  });

  test('an executable renamed .pdf is rejected by its content and nothing is stored', async ({
    page,
  }) => {
    await signedInUser(page, 'mismatch');
    await page.goto('/lists');
    await page.getByLabel('Archivo', { exact: true }).setInputFiles({
      name: 'lista.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('MZ\x90\x00\x03\x00\x00\x00 this is not a pdf'),
    });
    await page.getByRole('button', { name: 'Subir lista' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'no corresponde' }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/lists$/);
    await expect(page.getByTestId('lists-empty')).toBeVisible();
  });

  test('an unsupported format is rejected with its reason', async ({
    page,
  }) => {
    await signedInUser(page, 'unsupported');
    await page.goto('/lists');
    const file = page.getByLabel('Archivo', { exact: true });
    await file.setInputFiles({
      name: 'documento.docx',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('PK nothing useful'),
    });
    await page.getByRole('button', { name: 'Subir lista' }).click();
    await expect(
      page.getByRole('form', { name: 'Cargar una lista' }).getByRole('alert'),
    ).toContainText('Formato no aceptado');
    await expect(page.getByTestId('lists-empty')).toBeVisible();
  });

  test('a file over 10 MB is refused before it is sent', async ({ page }) => {
    await signedInUser(page, 'toolarge');
    await page.goto('/lists');
    let uploads = 0;
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/api/lists')) {
        uploads += 1;
      }
    });
    await page.getByLabel('Archivo', { exact: true }).setInputFiles({
      name: 'enorme.csv',
      mimeType: 'text/csv',
      buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 'a'),
    });
    await page.getByRole('button', { name: 'Subir lista' }).click();
    await expect(
      page.getByText('El archivo supera el máximo de 10 MB.'),
    ).toBeVisible();
    expect(uploads).toBe(0);
  });

  test('pasted text over 20.000 characters is refused', async ({ page }) => {
    await signedInUser(page, 'toolong');
    await page.goto('/lists');
    await page.getByLabel('Pegar texto').check();
    await page.getByLabel('Texto de la lista').fill('x'.repeat(20_001));
    await page.getByRole('button', { name: 'Subir lista' }).click();
    await expect(
      page.getByText('El texto supera el máximo de 20.000 caracteres.'),
    ).toBeVisible();
  });

  test('a SUPPLIER account has no lists: no link and the screen sends it away', async ({
    page,
  }) => {
    await signedInSupplier(page, 'nolists');
    await page.goto('/supplier');
    await expect(
      page
        .getByRole('navigation', { name: 'Principal' })
        .getByRole('link', { name: 'Mis listas' }),
    ).toHaveCount(0);
    await page.goto('/lists');
    await expect(page).toHaveURL(/\/supplier/);
    expect(await apiStatus(page, '/lists')).toBe(403);
  });

  test('the lists screen needs a session', async ({ page }) => {
    await page.goto('/lists');
    await expect(page).toHaveURL(/\/sign-in\?next=%2Flists$/);
  });
});

test.describe('HU-017 estados visibles', () => {
  test('the page follows processing by itself and ends in review, with no reload and no email', async ({
    page,
  }) => {
    const user = await signedInUser(page, 'processing');
    const listId = await seedList(user.email, {
      status: 'PROCESSING',
      progress: { done: 1, total: 4, unit: 'pages' },
      items: [],
      format: 'PDF',
      filename: 'pedido.pdf',
    });
    await page.goto(`/lists/${listId}`);
    await expect(shown(page, 'processing-progress')).toContainText(
      'Leídos 1 de 4 páginas',
    );
    await expect(
      page.getByRole('progressbar', { name: 'Avance de la lectura' }),
    ).toBeVisible();

    await setProgress(listId, 3, 4);
    await expect(shown(page, 'processing-progress')).toContainText(
      'Leídos 3 de 4 páginas',
    );

    await finishProcessing(listId, [
      { description: 'Guantes nitrilo M', quantity: '3', unit: 'caja' },
      { description: 'Resina compuesta A2', quantity: '2' },
    ]);
    await expect(shown(page, 'confirm-summary')).toContainText(
      '2 ítems, ninguno requiere revisión',
    );
    await expect(shown(page, 'processing')).toHaveCount(0);
    await expect(shown(page, 'list-item')).toHaveCount(2);
  });
});

test.describe('HU-022 privacidad de las listas', () => {
  test('another user never sees a list nor learns that it exists', async ({
    page,
    browser,
  }) => {
    const owner = await signedInUser(page, 'owner');
    const listId = await seedList(owner.email, {
      status: 'READY_FOR_REVIEW',
      name: 'Lista privada',
      items: [{ description: 'Guantes' }],
    });
    await page.goto('/lists');
    await expect(shown(page, 'list-row')).toContainText('Lista privada');

    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signedInUser(otherPage, 'intruder');
    await otherPage.goto('/lists');
    await expect(otherPage.getByTestId('lists-empty')).toBeVisible();
    await otherPage.goto(`/lists/${listId}`);
    await expect(
      otherPage.getByRole('heading', { name: 'Página no encontrada' }),
    ).toBeVisible();
    await expect(otherPage.getByText('Lista privada')).toHaveCount(0);
    // Same answer as for a list that never existed.
    expect(await apiStatus(otherPage, `/lists/${listId}`)).toBe(404);
    expect(
      await apiStatus(otherPage, '/lists/00000000-0000-4000-8000-000000000000'),
    ).toBe(404);
    expect(await apiStatus(otherPage, `/lists/${listId}/file`)).toBe(404);
    await other.close();
  });

  test('"Mis listas" shows name, state, items and versions, newest change first, and deletes with confirmation', async ({
    page,
  }) => {
    const user = await signedInUser(page, 'mine');
    const first = await seedList(user.email, {
      status: 'READY_FOR_REVIEW',
      name: 'Primera',
      items: [{ description: 'Uno' }, { description: 'Dos' }],
    });
    await seedList(user.email, {
      status: 'FAILED',
      name: 'Segunda',
      failure: { code: 'FILE_CORRUPT', reference: 'LST-FAILED01' },
    });
    await page.goto('/lists');
    const rows = shown(page, 'list-row');
    await expect(rows).toHaveCount(2);
    // Most recently modified first.
    await expect(rows.nth(0)).toContainText('Segunda');
    await expect(rows.nth(0)).toContainText('Con error');
    await expect(rows.nth(1)).toContainText('Primera');
    await expect(rows.nth(1)).toContainText('Borrador para revisar');
    await expect(rows.nth(1)).toContainText('2 ítems');
    await expect(rows.nth(1)).toContainText('0 versiones');

    await rows
      .nth(1)
      .getByRole('button', { name: /Eliminar la lista/ })
      .click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText(
      'todas sus versiones y su archivo original',
    );
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(rows).toHaveCount(2);
    await rows
      .nth(1)
      .getByRole('button', { name: /Eliminar la lista/ })
      .click();
    await page
      .getByRole('button', { name: 'Eliminar lista', exact: true })
      .click();
    await expect(rows).toHaveCount(1);
    expect(await apiStatus(page, `/lists/${first}`)).toBe(404);
  });
});
