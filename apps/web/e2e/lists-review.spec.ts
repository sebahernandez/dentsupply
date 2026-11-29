import { expect, test, type Page } from '@playwright/test';
import { signedInUser } from './support/app';
import { itemRow, listStatus, seedList, type SeedItem } from './support/lists';
import { shown } from './support/search';

// HU-018..HU-021 and HU-023 on the screen: review of the extracted items,
// ambiguities, editing with autosave, confirmation and errors. The extracted
// items are seeded where the worker writes them; every action is real.

const REVIEW_ITEMS: SeedItem[] = [
  {
    description: 'Guantes nitrilo M',
    quantity: '3',
    unit: 'caja',
    rawText: '3 x guantes nitrilo M',
    reasons: [
      { code: 'POSSIBLE_DUPLICATE', detail: { duplicateOfPositions: [6] } },
    ],
  },
  {
    description: 'Resina compuesta A2',
    quantity: null,
    reasons: [{ code: 'MISSING_QUANTITY' }],
    rawText: 'Resina compuesta A2',
    location: {
      type: 'SPREADSHEET',
      sheet: 'Pedido',
      row: 3,
      columns: ['A', 'B'],
    },
  },
  {
    description: 'Cemento ionomero',
    quantity: null,
    reasons: [{ code: 'AMBIGUOUS_QUANTITY', detail: { originalText: '2-3' } }],
    rawText: 'Cemento ionomero 2-3 cajas',
  },
  {
    description: 'Anestesia lidocaína',
    quantity: '1',
    rawText: 'Anestesia lidocaina 2%',
    location: { type: 'OCR', page: 2, box: { x0: 1, y0: 2, x1: 3, y1: 4 } },
    reasons: [
      {
        code: 'LOW_OCR_CONFIDENCE',
        detail: { words: [{ text: 'lidocaina', confidence: 55 }] },
      },
    ],
  },
  {
    description: 'Total',
    quantity: null,
    reasons: [{ code: 'NOT_AN_ITEM' }],
  },
  {
    description: 'Guantes nitrilo M',
    quantity: '3',
    unit: 'caja',
    reasons: [
      { code: 'POSSIBLE_DUPLICATE', detail: { duplicateOfPositions: [1] } },
    ],
  },
  { description: 'Mascarillas', quantity: '10', unit: 'caja' },
];

const row = (page: Page, position: number) =>
  page.locator(
    `[data-testid="list-item"][data-position="${position}"]:visible`,
  );

async function draft(page: Page, items: SeedItem[] = REVIEW_ITEMS) {
  const user = await signedInUser(page, 'review');
  const listId = await seedList(user.email, {
    status: 'READY_FOR_REVIEW',
    name: 'Pedido a revisar',
    items,
  });
  await page.goto(`/lists/${listId}`);
  await expect(shown(page, 'items-summary')).toBeVisible();
  return { user, listId };
}

async function editQuantity(page: Page, position: number, value: string) {
  await page
    .getByRole('button', { name: `Editar el ítem ${position}` })
    .click();
  const field = page
    .getByRole('group', { name: `Editar el ítem ${position}` })
    .getByLabel('Cantidad');
  await field.fill(value);
  await field.blur();
}

test.describe('HU-019 ambigüedades y HU-020 edición', () => {
  test('shows every item with a summary, the reasons in plain language and the origin', async ({
    page,
  }) => {
    await draft(page);
    await expect(shown(page, 'items-summary')).toHaveText(
      '7 ítems, 6 requieren revisión',
    );
    await expect(shown(page, 'list-item')).toHaveCount(7);

    await expect(row(page, 2)).toContainText('Falta la cantidad');
    await expect(row(page, 2)).toContainText('Sin cantidad');
    await expect(row(page, 2).getByTestId('item-origin')).toContainText(
      'Hoja «Pedido», fila 3, columnas A, B',
    );
    await expect(row(page, 3)).toContainText('Cantidad ambigua');
    await expect(row(page, 3)).toContainText('Texto original: «2-3»');
    await expect(row(page, 4)).toContainText('Lectura dudosa');
    await expect(row(page, 4).getByTestId('doubtful-word')).toHaveText(
      'lidocaina',
    );
    await expect(row(page, 4).getByTestId('item-origin')).toContainText(
      'Página 2',
    );
    await expect(row(page, 5)).toContainText('Probablemente no es un ítem');
    // Nothing was merged or dropped: both look-alike items are kept.
    await expect(row(page, 1)).toContainText('Posible duplicado');
    await expect(row(page, 6)).toContainText('Posible duplicado');
    await expect(row(page, 7)).not.toContainText('Requiere revisión');
  });

  test('can filter to the items that need review', async ({ page }) => {
    await draft(page);
    await page.getByLabel('Mostrar solo los que requieren revisión').check();
    await expect(shown(page, 'list-item')).toHaveCount(6);
    await expect(
      page.locator('[data-testid="list-item"][data-position="7"]:visible'),
    ).toHaveCount(0);
    await page.getByLabel('Mostrar solo los que requieren revisión').uncheck();
    await expect(shown(page, 'list-item')).toHaveCount(7);
  });

  test('a correction saves by itself, keeps the original visible and closes the reason', async ({
    page,
  }) => {
    const { listId } = await draft(page);
    await editQuantity(page, 2, '4');
    await expect(shown(page, 'item-saved')).toBeVisible();
    await expect(shown(page, 'items-summary')).toHaveText(
      '7 ítems, 5 requieren revisión',
    );
    await expect(row(page, 2).getByTestId('open-reason')).toHaveCount(0);
    await expect(row(page, 2).getByTestId('resolved-reason')).toContainText(
      'Falta la cantidad',
    );
    await expect(row(page, 2).getByTestId('item-extracted')).toContainText(
      'Resina compuesta A2 · Sin cantidad',
    );
    expect((await itemRow(listId, 2)).quantity).toBe('4');
    // A draft is exactly as it was left.
    await page.reload();
    await expect(shown(page, 'items-summary')).toHaveText(
      '7 ítems, 5 requieren revisión',
    );
    await expect(row(page, 2)).toContainText('4');
  });

  test('decimal quantities are accepted (0,5)', async ({ page }) => {
    const { listId } = await draft(page);
    await editQuantity(page, 3, '0,5');
    await expect(shown(page, 'item-saved')).toBeVisible();
    expect((await itemRow(listId, 3)).quantity).toBe('0.5');
    await page
      .getByRole('button', { name: 'Terminar de editar el ítem 3' })
      .click();
    await expect(
      row(page, 3).getByRole('definition').filter({ hasText: '0,5' }),
    ).toBeVisible();
  });

  for (const invalid of ['0', '-2', 'abc', '100001']) {
    test(`an invalid quantity (${invalid}) is rejected in the field and the stored value stays`, async ({
      page,
    }) => {
      const { listId } = await draft(page);
      await editQuantity(page, 1, invalid);
      const field = page
        .getByRole('group', { name: 'Editar el ítem 1' })
        .getByLabel('Cantidad');
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(
        row(page, 1).getByText('La cantidad debe ser un número mayor que 0'),
      ).toBeVisible();
      expect((await itemRow(listId, 1)).quantity).toBe('3');
      await page.reload();
      await expect(row(page, 1)).toContainText('3');
    });
  }

  test('"Está bien así" closes a flag without touching the item', async ({
    page,
  }) => {
    const { listId } = await draft(page);
    const before = await itemRow(listId, 6);
    await row(page, 6)
      .getByRole('button', { name: /Está bien así: Posible duplicado/ })
      .click();
    await expect(row(page, 6).getByTestId('open-reason')).toHaveCount(0);
    await expect(row(page, 6).getByTestId('resolved-reason')).toContainText(
      'confirmado como correcto',
    );
    const after = await itemRow(listId, 6);
    expect(after.description).toBe(before.description);
    expect(after.quantity).toBe(before.quantity);
  });

  test('adds an item by hand, deletes and restores it, and restores the extracted original', async ({
    page,
  }) => {
    const { listId } = await draft(page);
    const form = page.getByRole('form', { name: 'Agregar un ítem' });
    await form.getByLabel('Descripción').fill('Eyector de saliva');
    await form.getByLabel('Cantidad').fill('50');
    await form.getByRole('button', { name: 'Agregar ítem' }).click();
    await expect(row(page, 8)).toContainText('Eyector de saliva');
    await expect(row(page, 8)).toContainText('Agregado a mano');
    await expect(row(page, 8).getByTestId('item-origin')).toContainText(
      'no tiene evidencia de origen',
    );
    expect((await itemRow(listId, 8)).source).toBe('MANUAL');

    // A description is required.
    await form.getByRole('button', { name: 'Agregar ítem' }).click();
    await expect(
      form.getByText('La descripción no puede estar vacía'),
    ).toBeVisible();

    // Delete is reversible while the list is a draft.
    await row(page, 8)
      .getByRole('button', { name: 'Eliminar el ítem 8' })
      .click();
    await expect(row(page, 8)).toHaveAttribute('data-deleted', 'true');
    expect((await itemRow(listId, 8)).deleted).toBe(true);
    await row(page, 8)
      .getByRole('button', { name: 'Restaurar el ítem 8' })
      .click();
    await expect(row(page, 8)).toHaveAttribute('data-deleted', 'false');

    // Back to what the extraction produced.
    await editQuantity(page, 7, '99');
    await expect(shown(page, 'item-saved')).toBeVisible();
    await row(page, 7)
      .getByRole('button', { name: 'Restaurar el original del ítem 7' })
      .click();
    await expect
      .poll(async () => (await itemRow(listId, 7)).quantity)
      .toBe('10');
  });

  test('editing from two tabs never loses the first change', async ({
    page,
    context,
  }) => {
    const { listId } = await draft(page);
    const second = await context.newPage();
    await second.goto(`/lists/${listId}`);
    await expect(shown(second, 'items-summary')).toBeVisible();

    await editQuantity(page, 7, '11');
    await expect(shown(page, 'item-saved')).toBeVisible();
    // The second tab still holds the old version of the item.
    await editQuantity(second, 7, '12');
    await expect(shown(second, 'item-conflict')).toContainText(
      'cambió en otra pestaña',
    );
    await expect(shown(second, 'item-conflict')).toContainText(
      'Cantidad: «12»',
    );
    expect((await itemRow(listId, 7)).quantity).toBe('11');
    await second.close();
  });

  test('the whole edit can be done with the keyboard', async ({ page }) => {
    const { listId } = await draft(page);
    const edit = page.getByRole('button', { name: 'Editar el ítem 7' });
    await edit.focus();
    await page.keyboard.press('Enter');
    const quantity = page
      .getByRole('group', { name: 'Editar el ítem 7' })
      .getByLabel('Cantidad');
    await quantity.focus();
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('15');
    await page.keyboard.press('Tab');
    await expect
      .poll(async () => (await itemRow(listId, 7)).quantity)
      .toBe('15');
    // Every field has a label.
    for (const label of [
      'Descripción',
      'Cantidad',
      'Unidad',
      'Marca',
      'Código',
    ]) {
      await expect(
        page.getByRole('group', { name: 'Editar el ítem 7' }).getByLabel(label),
      ).toBeVisible();
    }
  });
});

test.describe('HU-021 confirmación', () => {
  test('a draft with pending items is not confirmed and says which ones', async ({
    page,
  }) => {
    const { listId } = await draft(page);
    await page
      .getByRole('button', { name: 'Confirmar lista completa' })
      .click();
    const blocked = shown(page, 'confirm-blocked');
    await expect(blocked).toContainText('Faltan resolver 6 pendientes');
    await expect(shown(page, 'blocked-item')).toHaveCount(6);
    await expect(blocked).toContainText(
      'Ítem 2: tiene motivos de revisión abiertos; falta la cantidad',
    );
    await expect(page).toHaveURL(new RegExp(`/lists/${listId}$`));
    expect(await listStatus(listId)).toBe('READY_FOR_REVIEW');
  });

  test('a list without active items cannot be confirmed', async ({ page }) => {
    await draft(page, [{ description: 'Unico', quantity: '1' }]);
    await row(page, 1)
      .getByRole('button', { name: 'Eliminar el ítem 1' })
      .click();
    await expect(row(page, 1)).toHaveAttribute('data-deleted', 'true');
    await page
      .getByRole('button', { name: 'Confirmar lista completa' })
      .click();
    await expect(shown(page, 'confirm-blocked')).toContainText(
      'La lista no tiene ítems',
    );
  });

  test('once everything is resolved the whole list is confirmed as a read-only version', async ({
    page,
  }) => {
    const { listId } = await draft(page, [
      { description: 'Guantes nitrilo M', quantity: '3', unit: 'caja' },
      {
        description: 'Resina compuesta A2',
        quantity: null,
        reasons: [{ code: 'MISSING_QUANTITY' }],
      },
    ]);
    await expect(shown(page, 'confirm-summary')).toContainText(
      '2 ítems, 1 requiere revisión',
    );
    await editQuantity(page, 2, '2');
    await expect(shown(page, 'confirm-summary')).toContainText(
      '2 ítems, ninguno requiere revisión',
    );
    await page
      .getByRole('button', { name: 'Confirmar lista completa' })
      .click();
    await expect(page).toHaveURL(new RegExp(`/lists/${listId}/versions/1$`));
    await expect(shown(page, 'version-number')).toHaveText('Versión 1');
    await expect(shown(page, 'read-only-note')).toBeVisible();
    // No editing controls on a confirmed version.
    await expect(
      page.getByRole('button', { name: /Editar|Eliminar|Confirmar/ }),
    ).toHaveCount(0);
    // The search has been queued; nothing is invented while it has not run.
    await expect(shown(page, 'search-status')).toBeVisible();
    await expect(shown(page, 'version-item')).toHaveCount(2);
    await expect(shown(page, 'version-item').first()).toContainText(
      'Búsqueda pendiente',
    );
    await expect(page.getByText(/sin resultados/i)).toHaveCount(0);
    // The draft route of a confirmed list leads to its latest version.
    await page.goto(`/lists/${listId}`);
    await expect(page).toHaveURL(new RegExp(`/lists/${listId}/versions/1$`));
  });
});

test.describe('HU-023 errores', () => {
  test('a failed reading shows a plain reason with a reference code, keeps the original and lets the user go on by hand', async ({
    page,
  }) => {
    const user = await signedInUser(page, 'failed');
    const listId = await seedList(user.email, {
      status: 'FAILED',
      name: 'Foto del pedido',
      format: 'JPG',
      filename: 'pedido.jpg',
      failure: { code: 'FILE_CORRUPT', reference: 'LST-7K2M9QXD' },
    });
    await page.goto(`/lists/${listId}`);
    await expect(shown(page, 'failure-message')).toContainText('dañado');
    await expect(shown(page, 'failure-reference')).toHaveText('LST-7K2M9QXD');
    // No technical detail.
    await expect(shown(page, 'failed')).not.toContainText(
      /stack|exception|ENOENT|undefined/i,
    );
    // The original is still reachable.
    const link = page.waitForResponse((r) => /\/file$/.test(r.url()));
    await page
      .getByRole('button', { name: 'Abrir el documento original' })
      .click();
    expect((await link).status()).toBe(200);

    await page.getByRole('button', { name: 'Cargar los ítems a mano' }).click();
    await expect(shown(page, 'confirm-panel')).toBeVisible();
    await expect(shown(page, 'items-empty')).toBeVisible();
    expect(await listStatus(listId)).toBe('READY_FOR_REVIEW');
    // The original stays one click away while transcribing.
    await expect(
      page.getByRole('button', { name: 'Abrir el documento original' }),
    ).toBeVisible();
    const form = page.getByRole('form', { name: 'Agregar un ítem' });
    await form.getByLabel('Descripción').fill('Guantes de nitrilo');
    await form.getByLabel('Cantidad').fill('2');
    await form.getByRole('button', { name: 'Agregar ítem' }).click();
    await expect(row(page, 1)).toContainText('Guantes de nitrilo');
  });

  test('a failed list can retry the reading', async ({ page }) => {
    const user = await signedInUser(page, 'retry');
    const listId = await seedList(user.email, {
      status: 'FAILED',
      failure: { code: 'FILE_UNREADABLE', reference: 'LST-AAAA2222' },
    });
    await page.goto(`/lists/${listId}`);
    await page
      .getByRole('button', { name: 'Volver a intentar la lectura' })
      .click();
    await expect(shown(page, 'processing')).toBeVisible();
    expect(await listStatus(listId)).toBe('UPLOADED');
  });

  test('unreadable parts are pending notices that block the confirmation until resolved', async ({
    page,
  }) => {
    const user = await signedInUser(page, 'partial');
    const listId = await seedList(user.email, {
      status: 'READY_FOR_REVIEW',
      format: 'PDF',
      filename: 'pedido.pdf',
      items: [{ description: 'Guantes nitrilo M', quantity: '3' }],
      warnings: [{ page: 3 }],
      notices: [
        {
          code: 'SHEET_IGNORED',
          sheet: 'Notas',
          reason: 'NO_RECOGNIZABLE_HEADERS',
        },
      ],
    });
    await page.goto(`/lists/${listId}`);
    await expect(shown(page, 'warnings')).toContainText(
      'No se pudo leer la página 3',
    );
    await expect(shown(page, 'notices')).toContainText(
      'Se ignoró la hoja «Notas»',
    );
    await expect(row(page, 1)).toContainText('Guantes nitrilo M');

    await page
      .getByRole('button', { name: 'Confirmar lista completa' })
      .click();
    await expect(shown(page, 'blocked-warning')).toContainText('página 3');
    expect(await listStatus(listId)).toBe('READY_FOR_REVIEW');

    await page
      .getByRole('button', {
        name: 'Marcar como resuelto: No se pudo leer la página 3',
      })
      .click();
    await expect(shown(page, 'warning')).toHaveAttribute(
      'data-resolved',
      'true',
    );
    await page
      .getByRole('button', { name: 'Confirmar lista completa' })
      .click();
    await expect(page).toHaveURL(new RegExp(`/lists/${listId}/versions/1$`));
  });

  test('reprocessing a draft warns before replacing edited items and runs only on confirmation', async ({
    page,
  }) => {
    const { listId } = await draft(page, [
      { description: 'Guantes nitrilo M', quantity: '3' },
      { description: 'Eyector', source: 'MANUAL', quantity: '5' },
    ]);
    await editQuantity(page, 1, '4');
    await expect(shown(page, 'item-saved')).toBeVisible();

    await page
      .getByRole('button', { name: 'Volver a procesar el archivo' })
      .click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('reemplazará los 1 ítem extraídos');
    await expect(dialog).toContainText('incluidos 1 ítem que editaste');
    await expect(dialog).toContainText(
      'Los 1 ítem que agregaste a mano se conservan',
    );
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    expect(await listStatus(listId)).toBe('READY_FOR_REVIEW');
    expect((await itemRow(listId, 1)).quantity).toBe('4');

    await page
      .getByRole('button', { name: 'Volver a procesar el archivo' })
      .click();
    await page.getByRole('button', { name: 'Reemplazar y reprocesar' }).click();
    await expect(shown(page, 'processing')).toBeVisible();
    expect(await listStatus(listId)).toBe('UPLOADED');
  });
});
