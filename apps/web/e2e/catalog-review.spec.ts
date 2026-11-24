import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  HOSTILE_DESCRIPTION,
  SEEDED,
  grantReviewer,
  publicationIdByTitle,
  versionCount,
} from './support/catalog';
import {
  WEB_ORIGIN,
  createVerifiedUser,
  newUser,
  signedInUser,
} from './support/app';

// The catalog is seeded once by e2e/global-setup.ts through the admin CLI.
// Every test that changes data owns a publication of its own, so the tests can
// run in parallel.

const REVIEWER_NAME = 'Revisora Ejemplo';

async function signInAsReviewer(page: Page) {
  const user = await signedInUser(page, 'reviewer', REVIEWER_NAME);
  // The same server script operators use; there is no screen or route for it.
  grantReviewer(user.email);
  return user;
}

async function openDetail(page: Page, title: string) {
  const id = await publicationIdByTitle(title);
  await page.goto(`/catalog-review/${id}`);
  await expect(
    page.getByRole('heading', { level: 1, name: title }),
  ).toBeVisible();
  return id;
}

/** Finds a queue row by title, loading more pages while needed. */
async function queueRow(page: Page, title: string): Promise<Locator> {
  const row = page
    .getByTestId('queue-row')
    .filter({ has: page.getByRole('link', { name: title, exact: true }) });
  const more = page.getByRole('button', { name: 'Cargar más' });
  // The first page must be on screen before looking for "Cargar más".
  await expect(page.getByTestId('queue-row').first()).toBeVisible();
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if ((await row.count()) > 0) return row;
    if (!(await more.isVisible())) break;
    const before = await page.getByTestId('queue-row').count();
    await more.click();
    await expect
      .poll(() => page.getByTestId('queue-row').count())
      .toBeGreaterThan(before);
  }
  return row;
}

async function pickVariant(page: Page, key: string) {
  const form = page.getByRole('form', { name: 'Corregir asociación' });
  await form.getByLabel('Buscar variante canónica').fill(key);
  await form.getByRole('button', { name: 'Buscar' }).click();
  await form.getByRole('radio', { name: new RegExp(key) }).check();
  return form;
}

test.describe('HU-029 acceso del personal', () => {
  test('a reviewer sees the nav entry and the queue with readable reasons', async ({
    page,
  }) => {
    await signInAsReviewer(page);
    await page.goto('/clinics');
    const nav = page.getByRole('navigation', { name: 'Principal' });
    await expect(
      nav.getByRole('link', { name: 'Revisión de catálogo' }),
    ).toBeVisible();
    await nav.getByRole('link', { name: 'Revisión de catálogo' }).click();
    await expect(page).toHaveURL(/\/catalog-review$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Revisión de catálogo' }),
    ).toBeVisible();

    // Paginated: the first page is full and "Cargar más" reveals the rest.
    const rows = page.getByTestId('queue-row');
    await expect(rows).toHaveCount(10);
    await page.getByRole('button', { name: 'Cargar más' }).click();
    await expect(rows.nth(10)).toBeVisible();

    const reasonsOf = async (title: string, expected: string[]) => {
      const row = await queueRow(page, title);
      const badges = row.getByRole('list', { name: 'Motivos de revisión' });
      for (const label of expected) {
        await expect(badges.getByText(label, { exact: true })).toBeVisible();
      }
      // Readable Spanish only: no raw reason codes.
      await expect(row).not.toContainText(/UNKNOWN_PACK_SIZE|AMBIGUOUS|TIE\b/);
      await expect(row.getByText('Proveedor E2E · Archivo E2E')).toBeVisible();
    };
    await reasonsOf(SEEDED.tie, ['Empate entre candidatas']);
    await reasonsOf(SEEDED.conflict, ['Identificador en conflicto']);
    await reasonsOf(SEEDED.hostile, ['Envase desconocido']);
    await reasonsOf('Caja x 50 carpules x 100 Relleno Uno', [
      'Presentación ambigua',
    ]);
    await reasonsOf(SEEDED.price, ['Precio ambiguo']);
  });

  test('a user without the role sees no nav entry and a not-found page', async ({
    page,
  }) => {
    await signedInUser(page, 'plain', 'Dra. Sin Rol');
    await page.goto('/clinics');
    const nav = page.getByRole('navigation', { name: 'Principal' });
    await expect(nav.getByRole('link', { name: 'Clínicas' })).toBeVisible();
    await expect(
      nav.getByRole('link', { name: 'Revisión de catálogo' }),
    ).toHaveCount(0);

    const id = await publicationIdByTitle(SEEDED.clean);
    for (const path of ['/catalog-review', `/catalog-review/${id}`]) {
      await page.goto(path);
      await expect(
        page.getByRole('heading', { level: 1, name: 'Página no encontrada' }),
      ).toBeVisible();
      await expect(page.getByText('Revisión de catálogo')).toHaveCount(0);
      await expect(page.getByText('Proveedor E2E')).toHaveCount(0);
    }

    // The API itself answers a bare 404 that says nothing about the feature.
    const queue = await page.request.get('/api/catalog-review/queue');
    expect(queue.status()).toBe(404);
    expect(await queue.json()).toEqual({
      statusCode: 404,
      message: 'Not Found',
    });
    expect((await page.request.get('/api/catalog-review/nope')).status()).toBe(
      404,
    );
    const caps = await page.request.get('/api/me/capabilities');
    expect(await caps.json()).toEqual({
      catalogReview: false,
      platformAdmin: false,
    });
  });
});

test.describe('HU-029 detalle de una publicación', () => {
  test('shows evidence, history, normalization, offer and versions', async ({
    page,
  }) => {
    await signInAsReviewer(page);
    await openDetail(page, SEEDED.clean);

    const link = page.getByTestId('current-link');
    await expect(link).toContainText('anestesia-ejemplo-2-18ml');
    await expect(link).toContainText('Automática');
    await expect(link).toContainText('coincidencia exacta');
    const evidence = link.getByTestId('evidence');
    await expect(
      evidence.getByText('Marca, línea y todos los atributos coinciden'),
    ).toBeVisible();
    await expect(
      evidence.getByRole('cell', { name: 'Marca', exact: true }),
    ).toBeVisible();
    await expect(
      evidence.getByRole('cell', { name: 'Línea de producto', exact: true }),
    ).toBeVisible();
    await expect(evidence.getByText(/Versión de las reglas: /)).toBeVisible();

    const history = page.getByRole('list', {
      name: 'Historial de asociaciones',
    });
    await expect(history.getByTestId('link-history-entry')).toHaveCount(1);
    await expect(history).toContainText('Vigente');

    const normalization = page.getByTestId('normalization');
    await expect(
      normalization.getByTestId('effective-Unidades por envase'),
    ).toHaveText('50');

    const offer = page.getByTestId('offer');
    await expect(offer).toContainText('12990 CLP');
    await expect(offer).toContainText('IVA incluido');
    // Seeded stock 25 in a FILE_IMPORT source: declared in stock, with the
    // exact quantity (staff only) and REPORTED for professionals.
    await expect(offer).toContainText('Disponibilidad declarada');
    await expect(offer).toContainText('En stock');
    await expect(offer).toContainText('Cantidad: 25');
    await expect(offer).toContainText('Disponible según el proveedor');
    await expect(page.getByTestId('price-history')).toHaveCount(0);
    await expect(page.getByTestId('provenance').first()).toBeVisible();
    await expect(offer).toContainText(
      'Despacho por confirmar con el proveedor',
    );

    const versions = page.getByRole('list', { name: 'Versiones originales' });
    await expect(versions.getByTestId('version')).toHaveCount(1);
    await expect(versions.getByTestId('raw-content').first()).toContainText(
      SEEDED.clean,
    );
    // Read-only: nothing in the originals can be edited or submitted.
    await expect(
      versions.locator('input, textarea, select, button'),
    ).toHaveCount(0);
    await expect(page.getByText('Contenido original inmutable')).toBeVisible();
  });

  test('unknown price, stock and shipping keep their explicit wording', async ({
    page,
  }) => {
    await signInAsReviewer(page);
    await openDetail(page, SEEDED.hostile);
    const offer = page.getByTestId('offer');
    await expect(offer).toContainText('Precio por consultar');
    await expect(offer).toContainText('Stock desconocido');
    await expect(offer).toContainText(
      'Despacho por confirmar con el proveedor',
    );
    await expect(offer).toContainText('IVA desconocido');
  });

  test('raw original content is shown as text and never executed', async ({
    page,
  }) => {
    await signInAsReviewer(page);
    let dialogs = 0;
    page.on('dialog', (dialog) => {
      dialogs += 1;
      void dialog.dismiss();
    });
    await openDetail(page, SEEDED.hostile);
    const raw = page.getByTestId('raw-content').first();
    await expect(raw).toContainText('<script>window.__xss = 1</script>');
    await expect(raw).toContainText('<img src=x onerror=');
    await expect(raw).toContainText(HOSTILE_DESCRIPTION.slice(0, 20));
    // Nothing was parsed as markup or executed.
    await expect(raw.locator('script, img, b')).toHaveCount(0);
    await expect(page.locator('main img')).toHaveCount(0);
    expect(
      await page.evaluate(
        () => (window as unknown as { __xss?: number }).__xss,
      ),
    ).toBeUndefined();
    expect(dialogs).toBe(0);
  });
});

test.describe('HU-029 correcciones', () => {
  test('corrects the link with a reason: the history shows a MANUAL entry and the queue updates', async ({
    page,
  }) => {
    await signInAsReviewer(page);
    await openDetail(page, SEEDED.link);
    await expect(page.getByTestId('current-link')).toContainText('Automática');

    const form = await pickVariant(page, 'resina-ejemplo-flow-a3-4g');
    await form.getByLabel('Nivel de coincidencia').selectOption('POSSIBLE');
    await form
      .getByLabel('Motivo de la corrección')
      .fill('La ficha del proveedor indica tono A3');
    await form.getByRole('button', { name: 'Guardar asociación' }).click();

    await expect(page.getByText('Asociación corregida.')).toBeVisible();
    // Audit result: who and when.
    await expect(
      page.getByText(`Registrado por ${REVIEWER_NAME}`),
    ).toBeVisible();
    const current = page.getByTestId('current-link');
    await expect(current).toContainText('resina-ejemplo-flow-a3-4g');
    await expect(current).toContainText('coincidencia posible');
    await expect(current).toContainText('Manual');

    const entries = page
      .getByRole('list', { name: 'Historial de asociaciones' })
      .getByTestId('link-history-entry');
    await expect(entries).toHaveCount(2);
    await expect(entries.first()).toHaveAttribute('data-origin', 'MANUAL');
    await expect(entries.first()).toContainText(
      'Motivo: La ficha del proveedor indica tono A3',
    );
    await expect(entries.first()).toContainText(
      `decidida por ${REVIEWER_NAME}`,
    );
    await expect(entries.nth(1)).toHaveAttribute('data-origin', 'AUTO');

    // The forms start empty again and the queue shows the manual link.
    await expect(
      page
        .getByRole('form', { name: 'Corregir asociación' })
        .getByLabel('Motivo de la corrección'),
    ).toHaveValue('');
    await page.goto('/catalog-review');
    const row = await queueRow(page, SEEDED.link);
    await expect(row).toContainText('resina-ejemplo-flow-a3-4g');
    await expect(row).toContainText('(Manual)');
  });

  test('resolves a tie by choosing the variant: the tie reason disappears', async ({
    page,
  }) => {
    await signInAsReviewer(page);
    await openDetail(page, SEEDED.tie);
    await expect(
      page
        .getByRole('list', { name: 'Motivos de revisión' })
        .getByText('Empate entre candidatas'),
    ).toBeVisible();
    await expect(page.getByTestId('current-link')).toContainText(
      'Sin asociación vigente',
    );

    const form = await pickVariant(page, 'resina-ejemplo-flow-a2-4g');
    await form
      .getByLabel('Motivo de la corrección')
      .fill('Es la jeringa de 4 g');
    await form.getByRole('button', { name: 'Guardar asociación' }).click();
    await expect(page.getByText('Asociación corregida.')).toBeVisible();
    await expect(
      page
        .getByRole('list', { name: 'Motivos de revisión' })
        .getByText('Empate entre candidatas'),
    ).toHaveCount(0);
    await expect(page.getByTestId('current-link')).toContainText(
      'coincidencia exacta',
    );
  });

  test('marks a publication as unclassified', async ({ page }) => {
    await signInAsReviewer(page);
    await openDetail(page, SEEDED.conflict);
    const form = page.getByRole('form', { name: 'Corregir asociación' });
    await form.getByLabel('Marcar como sin clasificar (sin canónico)').check();
    await form
      .getByLabel('Motivo de la corrección')
      .fill('El código pertenece a otra marca');
    await form.getByRole('button', { name: 'Guardar asociación' }).click();
    await expect(page.getByText('Asociación corregida.')).toBeVisible();
    await expect(page.getByTestId('current-link')).toContainText(
      'Sin clasificar',
    );
    await expect(
      page
        .getByRole('list', { name: 'Motivos de revisión' })
        .getByText('Identificador en conflicto'),
    ).toHaveCount(0);
  });

  test('a correction without a reason is rejected by the API and nothing changes', async ({
    page,
  }) => {
    await signInAsReviewer(page);
    await openDetail(page, SEEDED.linkNoReason);
    const form = await pickVariant(page, 'resina-ejemplo-flow-a3-4g');
    await form.getByRole('button', { name: 'Guardar asociación' }).click();

    const reason = form.getByLabel('Motivo de la corrección');
    await expect(reason).toBeFocused();
    await expect(reason).toHaveAttribute('aria-invalid', 'true');
    await expect(form.getByText('El motivo es obligatorio')).toBeVisible();
    await expect(page.getByText('Asociación corregida.')).toHaveCount(0);

    // Reloading proves it: still one automatic link and no manual one.
    await page.reload();
    const entries = page
      .getByRole('list', { name: 'Historial de asociaciones' })
      .getByTestId('link-history-entry');
    await expect(entries).toHaveCount(1);
    await expect(entries.first()).toHaveAttribute('data-origin', 'AUTO');
  });

  test('corrects units per pack: the effective value changes and the original does not', async ({
    page,
  }) => {
    await signInAsReviewer(page);
    const id = await openDetail(page, SEEDED.pack);
    const before = await versionCount(id);
    expect(before.count).toBe(1);
    const unitsRow = page.getByTestId('normalization').getByRole('row', {
      name: /Unidades por envase/,
    });
    await expect(page.getByTestId('effective-Unidades por envase')).toHaveText(
      'Desconocido',
    );
    await expect(
      page
        .getByRole('list', { name: 'Motivos de revisión' })
        .getByText('Envase desconocido'),
    ).toBeVisible();
    const rawBefore = await page.getByTestId('raw-content').first().innerText();

    const form = page.getByRole('form', { name: 'Corregir normalización' });
    await form.getByLabel('Unidades por envase').fill('12');
    await form
      .getByLabel('Motivo de la corrección')
      .fill('La ficha indica 12 jeringas por caja');
    await form.getByRole('button', { name: 'Guardar normalización' }).click();

    await expect(
      page.getByText('Normalización corregida y auditada.'),
    ).toBeVisible();
    await expect(page.getByTestId('effective-Unidades por envase')).toHaveText(
      '12',
    );
    // Automatic value stays unknown; the override column shows the correction.
    await expect(unitsRow.getByRole('cell').nth(1)).toHaveText('Desconocido');
    await expect(unitsRow.getByRole('cell').nth(2)).toHaveText('12');
    await expect(
      page
        .getByRole('list', { name: 'Motivos de revisión' })
        .getByText('Envase desconocido'),
    ).toHaveCount(0);

    // The original content and its versions are untouched.
    expect(await versionCount(id)).toEqual(before);
    await expect(page.getByTestId('version')).toHaveCount(1);
    expect(await page.getByTestId('raw-content').first().innerText()).toBe(
      rawBefore,
    );
  });

  test('reports an invalid number locally and the API error for the reason', async ({
    page,
  }) => {
    await signInAsReviewer(page);
    await openDetail(page, SEEDED.packRevert);
    const form = page.getByRole('form', { name: 'Corregir normalización' });
    await form.getByLabel('Unidades por envase').fill('doce');
    await form.getByRole('button', { name: 'Guardar normalización' }).click();
    await expect(form.getByLabel('Unidades por envase')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(form.getByText('Ingresa un número entero')).toBeVisible();

    await form.getByLabel('Unidades por envase').fill('12');
    await form.getByRole('button', { name: 'Guardar normalización' }).click();
    await expect(form.getByText('El motivo es obligatorio')).toBeVisible();
    await expect(page.getByTestId('effective-Unidades por envase')).toHaveText(
      'Desconocido',
    );
  });

  test('reverts a normalization correction after confirming with a reason', async ({
    page,
  }) => {
    await signInAsReviewer(page);
    await openDetail(page, SEEDED.packRevert);
    const form = page.getByRole('form', { name: 'Corregir normalización' });
    await form.getByLabel('Unidades por envase').fill('24');
    await form.getByLabel('Motivo de la corrección').fill('Dato de la ficha');
    await form.getByRole('button', { name: 'Guardar normalización' }).click();
    await expect(page.getByTestId('effective-Unidades por envase')).toHaveText(
      '24',
    );

    await page
      .getByRole('button', { name: 'Revertir correcciones de normalización' })
      .click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toBeVisible();
    // The reason is mandatory: the API refuses and the dialog stays open.
    await dialog.getByRole('button', { name: 'Revertir decisión' }).click();
    await expect(dialog.getByText('El motivo es obligatorio')).toBeVisible();
    await expect(page.getByTestId('effective-Unidades por envase')).toHaveText(
      '24',
    );

    await dialog.getByLabel('Motivo de la reversión').fill('Dato incorrecto');
    await dialog.getByRole('button', { name: 'Revertir decisión' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByText('Correcciones de normalización revertidas.'),
    ).toBeVisible();
    await expect(page.getByTestId('effective-Unidades por envase')).toHaveText(
      'Desconocido',
    );
    await expect(
      page
        .getByRole('list', { name: 'Motivos de revisión' })
        .getByText('Envase desconocido'),
    ).toBeVisible();
  });

  test('reverts a manual link decision: automatic matching applies again', async ({
    page,
  }) => {
    await signInAsReviewer(page);
    await openDetail(page, SEEDED.linkRevert);
    const revert = page.getByRole('button', {
      name: 'Revertir decisión manual de asociación',
    });
    await expect(revert).toBeDisabled();

    const form = await pickVariant(page, 'resina-ejemplo-flow-a3-4g');
    await form
      .getByLabel('Motivo de la corrección')
      .fill('Prueba de reversión');
    await form.getByRole('button', { name: 'Guardar asociación' }).click();
    await expect(page.getByTestId('current-link')).toContainText('Manual');

    await revert.click();
    const dialog = page.getByRole('alertdialog');
    await dialog.getByLabel('Motivo de la reversión').fill('Fue un error');
    await dialog.getByRole('button', { name: 'Revertir decisión' }).click();
    await expect(
      page.getByText('Decisión manual de asociación revertida.'),
    ).toBeVisible();

    await expect(page.getByTestId('current-link')).toContainText('Automática');
    await expect(page.getByTestId('current-link')).toContainText(
      'resina-ejemplo-flow-a2-4g',
    );
    // History keeps every step: automatic, manual (closed), automatic again.
    await expect(
      page
        .getByRole('list', { name: 'Historial de asociaciones' })
        .getByTestId('link-history-entry'),
    ).toHaveCount(3);
    await expect(revert).toBeDisabled();
  });

  test('resolves AMBIGUOUS_PRICE through the correction and leaves the queue', async ({
    page,
  }) => {
    await signInAsReviewer(page);
    await openDetail(page, SEEDED.price);
    const reasons = page.getByRole('list', { name: 'Motivos de revisión' });
    await expect(reasons.getByText('Precio ambiguo')).toBeVisible();
    await expect(page.getByTestId('offer')).toContainText(
      'Precio por consultar',
    );

    const form = page.getByRole('form', { name: 'Corregir normalización' });
    await form.getByLabel('Precio ambiguo').check();
    await form
      .getByLabel('Motivo de la corrección')
      .fill('Confirmado con el proveedor: el precio exacto no está disponible');
    await form.getByRole('button', { name: 'Guardar normalización' }).click();

    await expect(
      page.getByText('Normalización corregida y auditada.'),
    ).toBeVisible();
    await expect(reasons).toHaveCount(0);
    await expect(
      page.getByText(
        'Motivos marcados como resueltos por un revisor: Precio ambiguo',
      ),
    ).toBeVisible();

    await page.goto('/catalog-review');
    const row = await queueRow(page, SEEDED.price);
    await expect(row).toHaveCount(0);
  });
});

test.describe('HU-029 reportes de profesionales', () => {
  test('a reported publication shows the comment but never who reported it', async ({
    page,
    browser,
  }) => {
    const reporterName = 'Dra. Reportera Secreta';
    const reporter = await browser.newContext({ baseURL: WEB_ORIGIN });
    const reporterPage = await reporter.newPage();
    const reporterUser = newUser('reporter', reporterName);
    await createVerifiedUser(reporterPage, reporterUser);
    expect(
      (
        await reporterPage.request.post('/api/auth/login', {
          headers: { origin: WEB_ORIGIN },
          data: { email: reporterUser.email, password: reporterUser.password },
        })
      ).status(),
    ).toBe(200);

    const id = await publicationIdByTitle(SEEDED.reported);
    const send = () =>
      reporterPage.request.post(`/api/catalog/publications/${id}/report`, {
        headers: { origin: WEB_ORIGIN },
        data: { comment: 'No corresponde al tono A3' },
      });
    const first = await send();
    const second = await send(); // idempotent: same answer, no duplicate
    expect(first.status()).toBe(200);
    expect(await second.json()).toEqual(await first.json());
    await reporter.close();

    await signInAsReviewer(page);
    await page.goto('/catalog-review');
    const row = await queueRow(page, SEEDED.reported);
    await expect(row.getByText('Reportada por un usuario')).toBeVisible();
    await expect(row.getByText('No corresponde al tono A3')).toBeVisible();
    await expect(
      row.getByText('Reportes de profesionales abiertos: 1'),
    ).toBeVisible();

    await row.getByRole('link', { name: SEEDED.reported }).click();
    const reports = page.getByTestId('reports');
    await expect(reports).toContainText('No corresponde al tono A3');
    await expect(reports).toContainText('No se muestra quién reportó');

    const html = await page.content();
    expect(html).not.toContain(reporterName);
    expect(html).not.toContain(reporterUser.email);
    await page.goto('/catalog-review');
    await queueRow(page, SEEDED.reported);
    const queueHtml = await page.content();
    expect(queueHtml).not.toContain(reporterName);
    expect(queueHtml).not.toContain(reporterUser.email);
  });
});
