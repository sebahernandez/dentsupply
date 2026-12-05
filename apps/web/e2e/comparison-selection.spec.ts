import { expect, test, type Locator, type Page } from '@playwright/test';
import { WEB_ORIGIN } from './support/app';
import {
  comparableList,
  compareVersion,
  offer,
  seedSupplier,
  storedSearch,
  variantGroup,
} from './support/comparison';

// HU-047: the editable selection of a run. It starts from one strategy, lets
// the owner change the offer of each item among the eligible ones of that run
// (or leave it unassigned), recalculates at once and never touches the run.

const shown = (page: Page, testId: string): Locator =>
  page.locator(`[data-testid="${testId}"]:visible`);

const line = (page: Page, position: number) =>
  page.locator(
    `[data-testid="selection-item"][data-position="${position}"]:visible`,
  );

const totals = (page: Page) => shown(page, 'plan-totals');

async function setup(page: Page, prefix: string) {
  const a = await seedSupplier('Proveedor A');
  const b = await seedSupplier('Proveedor B');
  const resinA = offer({ supplier: a, title: 'Resina de A', price: '10000' });
  const resinB = offer({ supplier: b, title: 'Resina de B', price: '9800' });
  const bondA = offer({ supplier: a, title: 'Adhesivo de A', price: '8000' });
  const bondBPossible = offer({
    supplier: b,
    title: 'Adhesivo posible de B',
    level: 'POSSIBLE',
    price: '5000',
  });
  const cementA = offer({ supplier: a, title: 'Cemento de A', price: '5000' });
  const cementB = offer({ supplier: b, title: 'Cemento de B', price: '6000' });
  const { listId } = await comparableList(page, prefix, [
    {
      description: 'Resina',
      quantity: '2',
      unit: 'caja',
      search: storedSearch('Resina', [
        variantGroup('Resina', [resinA, resinB]),
      ]),
    },
    {
      description: 'Adhesivo',
      quantity: '1',
      unit: 'caja',
      search: storedSearch('Adhesivo', [
        variantGroup('Adhesivo', [bondA, bondBPossible]),
      ]),
    },
    {
      description: 'Cemento',
      quantity: '1',
      unit: 'caja',
      search: storedSearch('Cemento', [
        variantGroup('Cemento', [cementA, cementB]),
      ]),
    },
  ]);
  await compareVersion(page, listId);
  const runUrl = page.url();
  return {
    listId,
    runUrl,
    a,
    b,
    resinA,
    resinB,
    bondA,
    bondBPossible,
    cementB,
  };
}

async function startFrom(
  page: Page,
  strategy: 'Menos proveedores' | 'Menor costo',
) {
  await page
    .getByRole('button', { name: new RegExp(`Usar «${strategy}»`) })
    .click();
  await expect(page).toHaveURL(/\/selection$/);
}

test.describe('HU-047 selección editable', () => {
  test('starts from a strategy, recalculates at once, marks manual changes and goes back to the suggestion', async ({
    page,
  }) => {
    const s = await setup(page, 'selection');
    await startFrom(page, 'Menos proveedores');

    // Fewest suppliers: A alone, 3 of 3.
    await expect(shown(page, 'start-strategy')).toContainText(
      'Menos proveedores',
    );
    await expect(totals(page).getByTestId('supplier-count')).toHaveText(
      '1 proveedor',
    );
    await expect(totals(page).getByTestId('coverage')).toHaveText(
      '3 de 3 ítems cubiertos',
    );
    await expect(totals(page).getByTestId('known-total')).toHaveText(
      '33.000 CLP',
    );
    await expect(line(page, 1).getByTestId('adjusted-mark')).toHaveCount(0);

    // Change the resin to B: totals and subtotals recalculate, line marked.
    await line(page, 1)
      .getByRole('combobox')
      .selectOption(s.resinB.publicationId);
    await expect(line(page, 1).getByTestId('adjusted-mark')).toHaveText(
      'Ajustado manualmente',
    );
    await expect(totals(page).getByTestId('supplier-count')).toHaveText(
      '2 proveedores',
    );
    await expect(totals(page).getByTestId('known-total')).toHaveText(
      '32.600 CLP',
    );
    await expect(shown(page, 'subtotals')).toContainText('19.600 CLP');
    await expect(shown(page, 'subtotals')).toContainText(
      'despacho por confirmar con el proveedor',
    );
    await expect(shown(page, 'save-status')).toContainText('Cambios guardados');

    // The unapproved possible offer is not offered; nothing else is either.
    const adhesive = line(page, 2).getByRole('combobox');
    await expect(adhesive.locator('option')).toHaveText([
      'Sin asignar',
      /Adhesivo de A/,
    ]);

    // Back to the suggestion for that item only.
    await line(page, 1)
      .getByRole('button', { name: /Volver a la sugerencia/ })
      .click();
    await expect(line(page, 1).getByTestId('adjusted-mark')).toHaveCount(0);
    await expect(totals(page).getByTestId('known-total')).toHaveText(
      '33.000 CLP',
    );

    // Leaving an item unassigned takes it out of the subtotals and coverage.
    await line(page, 3).getByRole('combobox').selectOption('');
    await expect(totals(page).getByTestId('coverage')).toHaveText(
      '2 de 3 ítems cubiertos',
    );
    await expect(totals(page).getByTestId('known-total')).toHaveText(
      '28.000 CLP',
    );
    await expect(totals(page).getByTestId('plan-warnings')).toContainText(
      'Total incompleto',
    );
    await expect(line(page, 3).getByTestId('adjusted-mark')).toBeVisible();

    // Reset (asks first): every mark is gone.
    await line(page, 1)
      .getByRole('combobox')
      .selectOption(s.resinB.publicationId);
    await page.getByRole('button', { name: 'Reiniciar la selección' }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Reiniciar' })
      .click();
    await expect(
      page.locator('[data-testid="adjusted-mark"]:visible'),
    ).toHaveCount(0);
    await expect(totals(page).getByTestId('known-total')).toHaveText(
      '33.000 CLP',
    );

    // The run itself never changed: both strategies are as they were.
    await page.goto(s.runUrl);
    await expect(
      shown(page, 'strategy-MIN_COST').getByTestId('known-total'),
    ).toHaveText('32.600 CLP');
    await expect(
      shown(page, 'strategy-MIN_SUPPLIERS').getByTestId('known-total'),
    ).toHaveText('33.000 CLP');
  });

  test('quantities are read only and only offers eligible in the run can be assigned', async ({
    page,
  }) => {
    const s = await setup(page, 'fixed');
    await startFrom(page, 'Menor costo');
    await expect(page.getByRole('spinbutton')).toHaveCount(0);
    await expect(shown(page, 'fixed-quantities')).toContainText(
      'no se editan aquí',
    );
    await expect(line(page, 1).getByTestId('item-quantity')).toHaveText(
      'Cantidad: 2 caja',
    );

    // Straight to the API: the quantity and the unapproved offer are refused.
    const base = `/api/lists/${s.listId}/comparisons/${s.runUrl.split('/').pop()}/selection`;
    const current = (await (await page.request.get(base)).json()) as {
      selection: {
        version: number;
        lines: { itemId: string; position: number }[];
      };
    };
    const adhesive = current.selection.lines.find((l) => l.position === 2)!;
    const send = (data: Record<string, unknown>) =>
      page.request.put(`${base}/items/${adhesive.itemId}`, {
        headers: { origin: WEB_ORIGIN },
        data: { version: current.selection.version, ...data },
      });
    const quantity = await send({ publicationId: null, quantity: 9 });
    expect(quantity.status()).toBe(409);
    expect(((await quantity.json()) as { code: string }).code).toBe(
      'QUANTITY_FIXED',
    );
    const unapproved = await send({
      publicationId: s.bondBPossible.publicationId,
    });
    expect(unapproved.status()).toBe(409);
    expect(((await unapproved.json()) as { code: string }).code).toBe(
      'OFFER_NOT_ASSIGNABLE',
    );
  });

  test('one selection per run: starting again offers to restart it from the chosen strategy', async ({
    page,
  }) => {
    const s = await setup(page, 'restart');
    await startFrom(page, 'Menor costo');
    await line(page, 3).getByRole('combobox').selectOption('');
    await expect(totals(page).getByTestId('coverage')).toHaveText(
      '2 de 3 ítems cubiertos',
    );

    await page.goto(s.runUrl);
    await page
      .getByRole('button', { name: /Usar «Menos proveedores»/ })
      .click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('ya tiene una selección');
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await page.goto(`${s.runUrl}/selection`);
    await expect(totals(page).getByTestId('coverage')).toHaveText(
      '2 de 3 ítems cubiertos',
    );

    await page.goto(s.runUrl);
    await page
      .getByRole('button', { name: /Usar «Menos proveedores»/ })
      .click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Reiniciar la selección' })
      .click();
    await expect(page).toHaveURL(/\/selection$/);
    await expect(shown(page, 'start-strategy')).toContainText(
      'Menos proveedores',
    );
    await expect(totals(page).getByTestId('coverage')).toHaveText(
      '3 de 3 ítems cubiertos',
    );
  });

  test('two tabs: the stale one is told about the conflict and the first change is kept', async ({
    page,
    context,
  }) => {
    const s = await setup(page, 'tabs');
    await startFrom(page, 'Menos proveedores');
    const second = await context.newPage();
    await second.goto(`${s.runUrl}/selection`);
    await expect(totals(second).getByTestId('known-total')).toHaveText(
      '33.000 CLP',
    );

    await line(page, 1)
      .getByRole('combobox')
      .selectOption(s.resinB.publicationId);
    await expect(totals(page).getByTestId('known-total')).toHaveText(
      '32.600 CLP',
    );

    // The second tab still holds the old copy and saves a different change.
    await line(second, 3).getByRole('combobox').selectOption('');
    await expect(second.getByTestId('conflict')).toContainText(
      'La selección cambió',
    );
    await expect(second.getByTestId('conflict')).toContainText(
      'tu último cambio no se guardó',
    );
    // It now shows the first tab's change, not its own.
    await expect(totals(second).getByTestId('known-total')).toHaveText(
      '32.600 CLP',
    );
    await expect(totals(second).getByTestId('coverage')).toHaveText(
      '3 de 3 ítems cubiertos',
    );
    await expect(line(second, 1).getByTestId('adjusted-mark')).toBeVisible();
  });
});
