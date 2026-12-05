import { expect, test, type Locator, type Page } from '@playwright/test';
import { apiStatus } from './support/lists';
import { signedInUser } from './support/app';
import {
  comparableList,
  compareVersion,
  countRows,
  noResults,
  offer,
  seedSupplier,
  setSearchStatus,
  storeSearch,
  storedSearch,
  variantGroup,
  hoursAgo,
} from './support/comparison';

// HU-043 (compare a finished version), HU-044/HU-045 (both strategies side by
// side), HU-050 (history of runs). The worker does not run in this suite: the
// stored search of the version is written to the database; comparing and
// everything after goes through the real UI and API.

const shown = (page: Page, testId: string): Locator =>
  page.locator(`[data-testid="${testId}"]:visible`);

const runItem = (page: Page, position: number) =>
  page.locator(`[data-testid="run-item"][data-position="${position}"]:visible`);

test.describe('HU-043..HU-045 comparación dual', () => {
  test('both strategies side by side: providers, coverage, known total, difference, warnings and shipping never summed', async ({
    page,
  }) => {
    const a = await seedSupplier('Proveedor A');
    const b = await seedSupplier('Proveedor B');
    const { listId } = await comparableList(page, 'dual', [
      {
        description: 'Resina A2',
        quantity: '2',
        unit: 'caja',
        search: storedSearch('Resina A2', [
          variantGroup('Resina A2', [
            offer({ supplier: a, title: 'Resina A2 de A', price: '10000' }),
            offer({ supplier: b, title: 'Resina A2 de B', price: '9500' }),
          ]),
        ]),
      },
      {
        description: 'Adhesivo',
        quantity: '1',
        unit: 'caja',
        search: storedSearch('Adhesivo', [
          variantGroup('Adhesivo', [
            offer({
              supplier: a,
              title: 'Adhesivo de A',
              price: '8000',
              taxStatus: 'EXCLUDED',
            }),
          ]),
        ]),
      },
      {
        description: 'Cemento',
        quantity: '1',
        unit: 'caja',
        search: storedSearch('Cemento', [
          variantGroup('Cemento', [
            offer({
              supplier: a,
              title: 'Cemento de A',
              price: '5000',
              stale: true,
              verifiedAt: hoursAgo(120),
            }),
          ]),
        ]),
      },
      {
        description: 'Guantes',
        quantity: '1',
        unit: 'caja',
        search: storedSearch('Guantes', [
          variantGroup('Guantes', [
            offer({
              supplier: a,
              title: 'Guantes en dólares',
              price: '5',
              currency: 'USD',
            }),
          ]),
        ]),
      },
    ]);

    await compareVersion(page, listId);

    // Lowest cost: B wins the resin (2 x 9.500), A the rest; the USD offer is
    // not compared. Fewest suppliers: A alone covers the same three items.
    const cost = shown(page, 'strategy-MIN_COST');
    await expect(cost.getByTestId('supplier-count')).toHaveText(
      '2 proveedores',
    );
    await expect(cost.getByTestId('coverage')).toHaveText(
      '3 de 4 ítems cubiertos',
    );
    await expect(cost.getByTestId('known-total')).toHaveText('32.000 CLP');
    await expect(cost.getByTestId('versus-min-cost')).toHaveCount(0);
    const few = shown(page, 'strategy-MIN_SUPPLIERS');
    await expect(few.getByTestId('supplier-count')).toHaveText('1 proveedor');
    await expect(few.getByTestId('coverage')).toHaveText(
      '3 de 4 ítems cubiertos',
    );
    await expect(few.getByTestId('known-total')).toHaveText('33.000 CLP');
    await expect(few.getByTestId('versus-min-cost')).toHaveText(
      '+1.000 con 1 proveedor menos',
    );
    await expect(few.getByTestId('approximate')).toHaveCount(0);

    // Warnings of the totals: mixed VAT, outdated price, incomplete total.
    for (const strategy of [cost, few]) {
      const warnings = strategy.getByTestId('plan-warnings');
      await expect(warnings).toContainText('mezcla precios con y sin IVA');
      await expect(warnings).toContainText('1 precio desactualizado');
      await expect(warnings).toContainText('Total incompleto');
      // Shipping is never summed: every supplier says it is to be confirmed.
      for (const row of await strategy.getByTestId('supplier-row').all()) {
        await expect(row).toContainText(
          'despacho por confirmar con el proveedor',
        );
      }
    }
    await expect(shown(page, 'run-warnings')).toContainText(
      '1 oferta participa con precio desactualizado',
    );

    // Per item: the winner of each strategy, VAT status and outdated flag.
    const resin = runItem(page, 1);
    await expect(resin.getByTestId('item-minCost')).toContainText(
      'Resina A2 de B',
    );
    await expect(resin.getByTestId('item-minCost')).toContainText('19.000 CLP');
    await expect(resin.getByTestId('item-minCost')).toContainText('2 cajas');
    await expect(resin.getByTestId('item-minSuppliers')).toContainText(
      'Resina A2 de A',
    );
    await expect(
      runItem(page, 2).getByTestId('item-minCost').getByTestId('tax-flag'),
    ).toHaveText('IVA no incluido');
    await expect(
      runItem(page, 3).getByTestId('item-minCost').getByTestId('stale-flag'),
    ).toHaveText('Precio desactualizado');

    // The item without winner says why, and its USD offer is labeled.
    const gloves = runItem(page, 4);
    await expect(gloves.getByTestId('item-minCost')).toContainText(
      'otra moneda, no comparada',
    );
    await gloves.getByText('Ofertas que participaron').click();
    await expect(gloves.getByTestId('status-flag')).toHaveText(
      'Otra moneda, no comparada',
    );

    // No ecommerce vocabulary and nothing "sent" anywhere.
    const text = (await page.locator('main').innerText()).toLowerCase();
    for (const word of ['carrito', 'comprar', 'pedido', 'enviado']) {
      expect(text).not.toContain(word);
    }
    // The run did not touch the stored version: still one run, nothing else.
    expect(await countRows('comparison_runs', listId)).toBe(1);
  });

  test('"sin búsqueda" is never "sin resultados"; a partial search still compares and says how many items lack it', async ({
    page,
  }) => {
    const a = await seedSupplier('Proveedor A');
    const { listId } = await comparableList(page, 'partial', [
      {
        description: 'Con ofertas',
        quantity: '1',
        unit: 'caja',
        search: storedSearch('Con ofertas', [
          variantGroup('Con ofertas', [
            offer({ supplier: a, title: 'Oferta' }),
          ]),
        ]),
      },
      { description: 'Búsqueda fallida', quantity: '1', unit: 'caja' },
      {
        description: 'Nada en el catálogo',
        quantity: '1',
        unit: 'caja',
        search: noResults('Nada en el catálogo'),
      },
    ]);
    await compareVersion(page, listId);

    await expect(shown(page, 'run-warnings')).toContainText(
      '1 ítem figura sin búsqueda',
    );
    const failed = runItem(page, 2);
    await expect(failed.getByTestId('item-minCost')).toContainText(
      'Sin búsqueda',
    );
    await expect(failed).not.toContainText(/sin resultados/i);
    const empty = runItem(page, 3);
    await expect(empty.getByTestId('item-minCost')).toContainText(
      'Sin resultados',
    );
    await expect(empty).not.toContainText(/sin búsqueda/i);
    await expect(
      shown(page, 'strategy-MIN_COST').getByTestId('plan-warnings'),
    ).toContainText('1 ítem quedó sin búsqueda');
  });

  test('a search still running cannot be compared: the button waits, and a race is answered with the conflict and no run', async ({
    page,
  }) => {
    const a = await seedSupplier('Proveedor A');
    const { listId } = await comparableList(page, 'running', [
      {
        description: 'Resina',
        quantity: '1',
        unit: 'caja',
        search: storedSearch('Resina', [
          variantGroup('Resina', [offer({ supplier: a, title: 'Oferta' })]),
        ]),
      },
    ]);
    await expect(
      page.getByRole('button', { name: 'Comparar esta versión' }),
    ).toBeEnabled();

    // The refresh started after the page was drawn: the API refuses.
    await setSearchStatus(listId, 'RUNNING');
    await page.getByRole('button', { name: 'Comparar esta versión' }).click();
    await expect(shown(page, 'list-error')).toContainText('sigue en curso');
    await expect(page).toHaveURL(new RegExp(`/versions/1$`));
    expect(await countRows('comparison_runs', listId)).toBe(0);

    // Opened again, the screen follows the search by itself, button off.
    await page.reload();
    await expect(shown(page, 'compare-waiting')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Comparar esta versión' }),
    ).toBeDisabled();

    // Once it finishes, comparing works again.
    await setSearchStatus(listId, 'DONE');
    await expect(
      page.getByRole('button', { name: 'Comparar esta versión' }),
    ).toBeEnabled({ timeout: 15_000 });
  });

  test('results stored without the supplier id ask to refresh the results and compare again', async ({
    page,
  }) => {
    const a = await seedSupplier('Proveedor A');
    const { listId } = await comparableList(page, 'outdated', [
      {
        description: 'Resina',
        quantity: '1',
        unit: 'caja',
        search: storedSearch('Resina', [
          variantGroup('Resina', [
            offer({
              supplier: a,
              title: 'Oferta antigua',
              withoutSupplierId: true,
            }),
          ]),
        ]),
      },
    ]);
    await page.getByRole('button', { name: 'Comparar esta versión' }).click();
    const alert = shown(page, 'list-error');
    await expect(alert).toContainText('Actualiza los resultados');
    await expect(alert).toContainText('vuelve a comparar');
    expect(await countRows('comparison_runs', listId)).toBe(0);
  });
});

test.describe('HU-050 historial de comparaciones', () => {
  test('every comparison is a new fixed run; the history lists them newest first and a run never changes', async ({
    page,
  }) => {
    const a = await seedSupplier('Proveedor A');
    const item = (price: string) => ({
      description: 'Resina',
      quantity: '2',
      unit: 'caja',
      search: storedSearch('Resina', [
        variantGroup('Resina', [
          offer({ supplier: a, title: 'Resina de A', price }),
        ]),
      ]),
    });
    const { listId } = await comparableList(page, 'history', [item('10000')]);
    await compareVersion(page, listId);
    const first = page.url();
    await expect(
      shown(page, 'strategy-MIN_COST').getByTestId('known-total'),
    ).toHaveText('20.000 CLP');

    // The price changes in the version and it is compared again.
    await storeSearch(listId, [item('12000')]);
    await compareVersion(page, listId);
    const second = page.url();
    expect(second).not.toBe(first);
    await expect(
      shown(page, 'strategy-MIN_COST').getByTestId('known-total'),
    ).toHaveText('24.000 CLP');

    // The first run is exactly as it was.
    await page.goto(first);
    await expect(
      shown(page, 'strategy-MIN_COST').getByTestId('known-total'),
    ).toHaveText('20.000 CLP');
    expect(await countRows('comparison_runs', listId)).toBe(2);

    await page.goto(`/lists/${listId}/comparisons`);
    const rows = page.locator('[data-testid="history-row"]:visible');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).getByTestId('history-MIN_COST')).toContainText(
      '24.000 CLP',
    );
    await expect(rows.nth(1).getByTestId('history-MIN_COST')).toContainText(
      '20.000 CLP',
    );
    await expect(rows.nth(0)).toContainText('Versión 1');
    await expect(
      rows.nth(0).getByTestId('history-MIN_SUPPLIERS'),
    ).toContainText('1 ítem cubierto');
    await expect(rows.nth(0)).not.toContainText('Con selección');

    // Opening one goes to its result.
    await rows
      .nth(1)
      .getByRole('link', { name: /^Abrir/ })
      .click();
    await expect(page).toHaveURL(first);
  });

  test('deleting a run asks first, removes it with its selection and drafts, and the others stay', async ({
    page,
  }) => {
    const a = await seedSupplier('Proveedor A', [['WHATSAPP', '56911112222']]);
    const { listId } = await comparableList(page, 'delete', [
      {
        description: 'Resina',
        quantity: '1',
        unit: 'caja',
        search: storedSearch('Resina', [
          variantGroup('Resina', [offer({ supplier: a, title: 'Oferta' })]),
        ]),
      },
    ]);
    await compareVersion(page, listId);
    const kept = page.url();
    await compareVersion(page, listId);
    const doomed = page.url();

    // Give the second run a selection and a draft.
    await shown(page, 'strategy-MIN_COST')
      .getByRole('button', { name: /punto de partida/ })
      .click();
    await expect(page).toHaveURL(/\/selection$/);
    await page
      .getByRole('link', { name: 'Preparar solicitudes de cotización' })
      .click();
    await page.getByRole('button', { name: 'Generar borradores' }).click();
    await expect(shown(page, 'draft')).toHaveCount(1);
    expect(await countRows('rfq_drafts', listId)).toBe(1);
    expect(await countRows('comparison_selections', listId)).toBe(1);

    await page.goto(`/lists/${listId}/comparisons`);
    const rows = page.locator('[data-testid="history-row"]:visible');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Con selección');
    await expect(rows.nth(0)).toContainText('1 borrador');
    await expect(rows.nth(1)).not.toContainText('Con selección');

    await rows
      .nth(0)
      .getByRole('button', { name: /^Eliminar/ })
      .click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('selección');
    await expect(dialog).toContainText('borradores');
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(rows).toHaveCount(2);
    expect(await countRows('comparison_runs', listId)).toBe(2);

    await rows
      .nth(0)
      .getByRole('button', { name: /^Eliminar/ })
      .click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Eliminar comparación' })
      .click();
    await expect(rows).toHaveCount(1);
    expect(await countRows('comparison_runs', listId)).toBe(1);
    expect(await countRows('rfq_drafts', listId)).toBe(0);
    expect(await countRows('comparison_selections', listId)).toBe(0);

    // The deleted run is "not found"; the other one still opens.
    await page.goto(doomed);
    await expect(
      page.getByRole('heading', { name: 'Página no encontrada' }),
    ).toBeVisible();
    await page.goto(kept);
    await expect(shown(page, 'strategies')).toBeVisible();
  });

  test('another user never sees a run nor learns that it exists', async ({
    page,
    browser,
  }) => {
    const a = await seedSupplier('Proveedor A');
    const { listId } = await comparableList(page, 'owner', [
      {
        description: 'Resina privada',
        quantity: '1',
        unit: 'caja',
        search: storedSearch('Resina privada', [
          variantGroup('Resina privada', [
            offer({ supplier: a, title: 'Oferta privada' }),
          ]),
        ]),
      },
    ]);
    await compareVersion(page, listId);
    const runUrl = page.url();
    const runId = runUrl.split('/').pop()!;

    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signedInUser(otherPage, 'intruder');
    for (const path of [
      `/lists/${listId}/comparisons`,
      `/lists/${listId}/comparisons/${runId}`,
      `/lists/${listId}/comparisons/${runId}/selection`,
      `/lists/${listId}/comparisons/${runId}/drafts`,
    ]) {
      await otherPage.goto(path);
      await expect(
        otherPage.getByRole('heading', { name: 'Página no encontrada' }),
      ).toBeVisible();
      await expect(otherPage.getByText('Resina privada')).toHaveCount(0);
    }
    // Same answer as for something that never existed.
    const missing = '00000000-0000-4000-8000-000000000000';
    expect(
      await apiStatus(otherPage, `/lists/${listId}/comparisons/${runId}`),
    ).toBe(404);
    expect(
      await apiStatus(otherPage, `/lists/${missing}/comparisons/${missing}`),
    ).toBe(404);
    await other.close();
  });
});
