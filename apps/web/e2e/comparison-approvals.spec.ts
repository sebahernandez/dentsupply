import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  alternativeGroup,
  comparableList,
  compareVersion,
  offer,
  seedSupplier,
  storeSearch,
  storedSearch,
  unclassifiedGroup,
  variantGroup,
  type ComparableItem,
} from './support/comparison';

// HU-046 (the owner approves offers that are not exact matches, per item and
// per version) and the choice of variants (HU-044/HU-046). Approvals and
// choices are made in the confirmed version; they only change the comparisons
// made afterwards.

const shown = (page: Page, testId: string): Locator =>
  page.locator(`[data-testid="${testId}"]:visible`);

const versionItem = (page: Page, position: number) =>
  page.locator(
    `[data-testid="version-item"][data-position="${position}"]:visible`,
  );

const runItem = (page: Page, position: number) =>
  page.locator(`[data-testid="run-item"][data-position="${position}"]:visible`);

async function openResults(page: Page, position: number) {
  await versionItem(page, position)
    .getByRole('button', { name: /Ver resultados/ })
    .click();
}

test.describe('HU-046 aprobar ofertas por ítem', () => {
  test('a possible offer does not compete until it is approved; revoking leaves earlier runs as they were', async ({
    page,
  }) => {
    const a = await seedSupplier('Proveedor A');
    const b = await seedSupplier('Proveedor B');
    const { listId } = await comparableList(page, 'approve', [
      {
        description: 'Resina A2',
        quantity: '1',
        unit: 'caja',
        search: storedSearch('Resina A2', [
          variantGroup('Resina A2', [
            offer({ supplier: a, title: 'Resina exacta de A', price: '10000' }),
            offer({
              supplier: b,
              title: 'Resina posible de B',
              level: 'POSSIBLE',
              price: '8000',
            }),
          ]),
        ]),
      },
    ]);
    const cost = () => shown(page, 'strategy-MIN_COST');

    // Not approved: it is shown as available to approve, but it does not compete.
    await compareVersion(page, listId);
    const first = page.url();
    await expect(runItem(page, 1).getByTestId('item-minCost')).toContainText(
      'Resina exacta de A',
    );
    await expect(
      runItem(page, 1).getByTestId('non-participating'),
    ).toContainText('1 oferta no participó');
    await expect(
      runItem(page, 1).getByTestId('available-to-approve'),
    ).toContainText('Resina posible de B');
    await expect(cost().getByTestId('known-total')).toHaveText('10.000 CLP');

    // The exact offer needs no approval, the possible one does; one variant
    // needs no choice of variant.
    await page.goto(`/lists/${listId}/versions/1`);
    await openResults(page, 1);
    const offers = versionItem(page, 1).getByTestId('offer');
    await expect(offers).toHaveCount(2);
    await expect(
      offers
        .filter({ hasText: 'Resina exacta de A' })
        .getByTestId('approval-actions'),
    ).toHaveCount(0);
    await expect(
      versionItem(page, 1).getByTestId('variant-choice'),
    ).toHaveCount(0);

    // Approving shows differences and evidence first; nothing is saved by
    // opening the dialog or cancelling it.
    const possible = offers.filter({ hasText: 'Resina posible de B' });
    await possible.getByRole('button', { name: /^Aprobar/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('approve-differences')).toContainText(
      'Tono: la fuente no lo declara',
    );
    await expect(dialog.getByTestId('evidence')).toBeVisible();
    await expect(dialog.getByTestId('alternative-warning')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(possible.getByTestId('approved-badge')).toHaveCount(0);
    await possible.getByRole('button', { name: /^Aprobar/ }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Aprobar para este ítem' })
      .click();
    await expect(possible.getByTestId('approved-badge')).toBeVisible();

    // Only the comparisons made afterwards use it; the first run is intact.
    await compareVersion(page, listId);
    const second = page.url();
    await expect(runItem(page, 1).getByTestId('item-minCost')).toContainText(
      'Resina posible de B',
    );
    await expect(runItem(page, 1).getByTestId('item-minCost')).toContainText(
      'Aprobada por ti',
    );
    await expect(cost().getByTestId('known-total')).toHaveText('8.000 CLP');
    await page.goto(first);
    await expect(cost().getByTestId('known-total')).toHaveText('10.000 CLP');

    // Revoking: the next run does not use it and the previous one keeps it.
    await page.goto(`/lists/${listId}/versions/1`);
    await openResults(page, 1);
    await possible
      .getByRole('button', { name: /^Revocar la aprobación/ })
      .click();
    await expect(possible.getByTestId('approved-badge')).toHaveCount(0);
    await compareVersion(page, listId);
    await expect(cost().getByTestId('known-total')).toHaveText('10.000 CLP');
    await page.goto(second);
    await expect(cost().getByTestId('known-total')).toHaveText('8.000 CLP');
    await expect(runItem(page, 1).getByTestId('item-minCost')).toContainText(
      'Aprobada por ti',
    );
  });

  test('an alternative shows the non-equivalence warning and needs one more explicit confirmation; an unclassified offer is treated as possible', async ({
    page,
  }) => {
    const a = await seedSupplier('Proveedor A');
    const c = await seedSupplier('Proveedor C');
    const d = await seedSupplier('Proveedor D');
    const { listId } = await comparableList(page, 'alt', [
      {
        description: 'Resina A2',
        quantity: '1',
        unit: 'caja',
        search: storedSearch(
          'Resina A2',
          [
            variantGroup('Resina A2', [
              offer({
                supplier: a,
                title: 'Resina exacta de A',
                price: '10000',
              }),
            ]),
            unclassifiedGroup('Resina sin clasificar', [
              offer({
                supplier: d,
                title: 'Resina sin clasificar de D',
                level: null,
                price: '9000',
              }),
            ]),
          ],
          [
            alternativeGroup('Otra línea', [
              offer({
                supplier: c,
                title: 'Alternativa de C',
                level: 'ALTERNATIVE',
                price: '5000',
              }),
            ]),
          ],
        ),
      },
    ]);
    await openResults(page, 1);
    const alternative = versionItem(page, 1)
      .getByTestId('offer')
      .filter({ hasText: 'Alternativa de C' });
    await alternative.getByRole('button', { name: /^Aprobar/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByTestId('alternative-warning')).toContainText(
      'no es equivalente',
    );
    const confirm = dialog.getByRole('button', {
      name: 'Aprobar para este ítem',
    });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel(/Entiendo que no es equivalente/).check();
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(alternative.getByTestId('approved-badge')).toBeVisible();

    // Unclassified: no level, no clinical evidence, same approval as possible.
    const unclassified = versionItem(page, 1)
      .getByTestId('offer')
      .filter({ hasText: 'Resina sin clasificar de D' });
    await unclassified.getByRole('button', { name: /^Aprobar/ }).click();
    const second = page.getByRole('dialog');
    await expect(second.getByTestId('evidence')).toContainText(
      'no hay evidencia',
    );
    await expect(second.getByTestId('alternative-warning')).toHaveCount(0);
    await second
      .getByRole('button', { name: 'Aprobar para este ítem' })
      .click();
    await expect(unclassified.getByTestId('approved-badge')).toBeVisible();

    // Both compete now: the cheapest known cost is the alternative's.
    await compareVersion(page, listId);
    await expect(runItem(page, 1).getByTestId('item-minCost')).toContainText(
      'Alternativa de C',
    );
    await expect(
      shown(page, 'strategy-MIN_COST').getByTestId('known-total'),
    ).toHaveText('5.000 CLP');
  });

  test('the approval survives a refresh of the results while the offer stays; if it disappears it reads "aprobada, ya no disponible" and does not compete', async ({
    page,
  }) => {
    const a = await seedSupplier('Proveedor A');
    const b = await seedSupplier('Proveedor B');
    const exact = offer({
      supplier: a,
      title: 'Resina exacta de A',
      price: '10000',
    });
    const possible = offer({
      supplier: b,
      title: 'Resina posible de B',
      level: 'POSSIBLE',
      price: '8000',
    });
    const withBoth: ComparableItem = {
      description: 'Resina A2',
      quantity: '1',
      unit: 'caja',
      search: storedSearch('Resina A2', [
        variantGroup('Resina A2', [exact, possible]),
      ]),
    };
    const { listId } = await comparableList(page, 'gone', [withBoth]);
    await openResults(page, 1);
    const card = versionItem(page, 1)
      .getByTestId('offer')
      .filter({ hasText: 'Resina posible de B' });
    await card.getByRole('button', { name: /^Aprobar/ }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Aprobar para este ítem' })
      .click();
    await expect(card.getByTestId('approved-badge')).toBeVisible();

    // Refreshed results that still include the offer: the approval stays.
    await storeSearch(listId, [withBoth]);
    await page.reload();
    await openResults(page, 1);
    await expect(
      versionItem(page, 1).getByTestId('approved-badge'),
    ).toBeVisible();
    await expect(
      versionItem(page, 1).getByTestId('approval-unavailable'),
    ).toHaveCount(0);

    // Refreshed results without it: no effect, said so, and it does not compete.
    await storeSearch(listId, [
      {
        ...withBoth,
        search: storedSearch('Resina A2', [variantGroup('Resina A2', [exact])]),
      },
    ]);
    await page.reload();
    await expect(
      versionItem(page, 1).getByTestId('approval-unavailable'),
    ).toContainText('aprobada, ya no disponible');
    await compareVersion(page, listId);
    await expect(runItem(page, 1).getByTestId('approval-gone')).toContainText(
      'aprobada, ya no disponible',
    );
    await expect(runItem(page, 1).getByTestId('item-minCost')).toContainText(
      'Resina exacta de A',
    );
  });
});

test.describe('HU-044/HU-046 elegir variante', () => {
  test('an item with several variants does not compete until some are chosen; the chosen ones compete with each other', async ({
    page,
  }) => {
    const a = await seedSupplier('Proveedor A');
    const b = await seedSupplier('Proveedor B');
    const { listId } = await comparableList(page, 'variants', [
      {
        description: 'Resina',
        quantity: '1',
        unit: 'caja',
        search: storedSearch('Resina', [
          variantGroup('Resina tono A2', [
            offer({ supplier: a, title: 'Resina A2 de A', price: '10000' }),
          ]),
          variantGroup('Resina tono A3', [
            offer({ supplier: b, title: 'Resina A3 de B', price: '9000' }),
          ]),
        ]),
      },
    ]);

    // Nothing chosen: no ofertas compiten, with the reason and where to fix it.
    await compareVersion(page, listId);
    await expect(runItem(page, 1).getByTestId('item-minCost')).toContainText(
      'Elegir variante',
    );
    await expect(
      shown(page, 'strategy-MIN_COST').getByTestId('known-total'),
    ).toHaveText('0 CLP');
    await expect(shown(page, 'run-warnings')).toContainText(
      '1 ítem necesita que elijas variante',
    );

    // Choosing both makes them compete: the cheaper variant wins.
    await page.goto(`/lists/${listId}/versions/1`);
    const panel = versionItem(page, 1).getByTestId('variant-choice');
    await expect(panel).toContainText('Falta elegir');
    const save = panel.getByRole('button', { name: 'Guardar elección' });
    await expect(save).toBeDisabled();
    await panel.getByLabel('Resina tono A2').check();
    await panel.getByLabel('Resina tono A3').check();
    await save.click();
    await expect(panel).toContainText('Elegida');
    await compareVersion(page, listId);
    await expect(runItem(page, 1).getByTestId('item-minCost')).toContainText(
      'Resina A3 de B',
    );
    await expect(runItem(page, 1).getByTestId('variants-note')).toContainText(
      'Aceptadas: Resina tono A2, Resina tono A3',
    );

    // Changing the choice only affects later runs; the other variant stays out.
    await page.goto(`/lists/${listId}/versions/1`);
    await versionItem(page, 1)
      .getByTestId('variant-choice')
      .getByLabel('Resina tono A3')
      .uncheck();
    await versionItem(page, 1)
      .getByRole('button', { name: 'Guardar elección' })
      .click();
    await expect(
      versionItem(page, 1).getByTestId('variant-choice'),
    ).toContainText('Elegida');
    await compareVersion(page, listId);
    await expect(runItem(page, 1).getByTestId('item-minCost')).toContainText(
      'Resina A2 de A',
    );
    await expect(
      runItem(page, 1).getByTestId('non-participating'),
    ).toContainText('por pertenecer a una variante que no elegiste');

    // Withdrawing the choice puts the item back to "elegir variante".
    await page.goto(`/lists/${listId}/versions/1`);
    await versionItem(page, 1)
      .getByRole('button', { name: 'Quitar elección' })
      .click();
    await expect(
      versionItem(page, 1).getByTestId('variant-choice'),
    ).toContainText('Falta elegir');
  });
});
