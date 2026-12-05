import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  captureOpenedLinks,
  comparableList,
  compareVersion,
  noResults,
  offer,
  openedLinks,
  seedSupplier,
  storedSearch,
  variantGroup,
  countRows,
  type TestSupplier,
} from './support/comparison';

// HU-048 (one editable draft per supplier, autosave, "la selección cambió")
// and HU-049 (open WhatsApp or e-mail only on click, several channels, long
// texts, copy, private log). Nothing is ever sent and no draft reads as sent.

const shown = (page: Page, testId: string): Locator =>
  page.locator(`[data-testid="${testId}"]:visible`);

const draftOf = (page: Page, supplier: TestSupplier) =>
  page.locator(
    `[data-testid="draft"][data-supplier="${supplier.name}"]:visible`,
  );

async function setup(page: Page, prefix: string) {
  const a = await seedSupplier('Proveedor A', [
    ['WHATSAPP', '56911112222'],
    ['EMAIL', 'ventas@a.example.test'],
  ]);
  const b = await seedSupplier('Proveedor B', [
    ['WHATSAPP', '56933334444'],
    ['WHATSAPP', '56955556666'],
    ['EMAIL', 'ventas@b.example.test'],
  ]);
  const c = await seedSupplier('Proveedor C', [
    ['PHONE', '56223456789'],
    ['PRODUCT_PAGE', 'https://tienda.example.test/c'],
  ]);
  const resinA = offer({
    supplier: a,
    title: 'Resina Ejemplo Flow A2 4 g',
    code: 'RX-12',
    brand: 'Marca Ejemplo',
    price: '10000',
  });
  const resinB = offer({ supplier: b, title: 'Resina de B', price: '10500' });
  const sealantC = offer({ supplier: c, title: 'Sellante de C', price: null });
  const { listId, user } = await comparableList(page, prefix, [
    {
      description: 'Resina A2',
      quantity: '2',
      unit: 'caja',
      search: storedSearch('Resina A2', [
        variantGroup('Resina A2', [resinA, resinB]),
      ]),
    },
    {
      description: 'Adhesivo',
      quantity: '1',
      unit: 'caja',
      search: storedSearch('Adhesivo', [
        variantGroup('Adhesivo', [
          offer({ supplier: b, title: 'Adhesivo de B', price: '7000' }),
        ]),
      ]),
    },
    {
      description: 'Sellante',
      quantity: '1',
      unit: 'caja',
      search: storedSearch('Sellante', [variantGroup('Sellante', [sealantC])]),
    },
    {
      description: 'Guantes',
      quantity: '1',
      unit: 'caja',
      search: noResults('Guantes'),
    },
  ]);
  await compareVersion(page, listId);
  const runUrl = page.url();
  await page.getByRole('button', { name: /Usar «Menor costo»/ }).click();
  await expect(page).toHaveURL(/\/selection$/);
  // "Precio por consultar" offers are not picked by the lowest-cost strategy,
  // but the owner may assign them: that supplier gets a draft like any other.
  await page
    .locator('[data-testid="selection-item"][data-position="3"]:visible')
    .getByRole('combobox')
    .selectOption(sealantC.publicationId);
  await expect(shown(page, 'save-status')).toContainText('Cambios guardados');
  return { listId, runUrl, user, a, b, c, resinB };
}

async function generate(page: Page, runUrl: string) {
  await page.goto(`${runUrl}/drafts`);
  await expect(shown(page, 'no-drafts')).toBeVisible();
  await page.getByRole('button', { name: 'Generar borradores' }).click();
  await expect(shown(page, 'draft')).not.toHaveCount(0);
}

test.describe('HU-048 borradores de solicitud de cotización', () => {
  test('one draft per supplier with assigned items, neutral text without prices nor user data, editable with autosave, never "sent"', async ({
    page,
  }) => {
    const s = await setup(page, 'drafts');
    await generate(page, s.runUrl);

    // A (resin), B (adhesive), C (sealant, price on request); the item without
    // offers is in no draft.
    await expect(shown(page, 'draft')).toHaveCount(3);
    await expect(draftOf(page, s.a)).toContainText('1 ítem');
    await expect(draftOf(page, s.c)).toContainText('1 ítem');
    const body = await draftOf(page, s.a).getByLabel('Mensaje').inputValue();
    expect(body).toContain('Resina A2');
    expect(body).toContain('Resina Ejemplo Flow A2 4 g');
    expect(body).toContain('RX-12');
    expect(body).toContain('Marca Ejemplo');
    expect(body).toContain('2 cajas');
    for (const ask of [
      'precio',
      'iva',
      'disponibilidad',
      'despacho',
      'plazo',
    ]) {
      expect(body.toLowerCase()).toContain(ask);
    }
    // No price seen on the platform, no data of the user, no shop words.
    expect(body).not.toMatch(/10\.?000/);
    expect(body).not.toContain(s.user.name);
    expect(body).not.toContain(s.user.email);
    expect(body.toLowerCase()).not.toMatch(/\b(pedido|compra|orden)\b/);
    expect(await draftOf(page, s.a).getByLabel('Asunto').inputValue()).toBe(
      'Solicitud de cotización',
    );
    await expect(draftOf(page, s.c).getByLabel('Mensaje')).toHaveValue(
      /Sellante/,
    );
    await expect(page.getByText('Guantes')).toHaveCount(0);

    // Never "sent" anywhere; it says the user opens and sends it.
    await expect(shown(page, 'never-sent')).toContainText('no envía nada');
    expect(await page.locator('main').innerText()).not.toMatch(
      /\b(enviado|enviada|recibido)\b/i,
    );
    await expect(draftOf(page, s.a).getByTestId('draft-state')).toHaveText(
      'Borrador',
    );
    expect(await countRows('rfq_drafts', s.listId)).toBe(3);

    // Free editing is saved by itself and kept when opened again.
    const draft = draftOf(page, s.a);
    await draft.getByLabel('Asunto').fill('Solicitud de cotización urgente');
    const bodySaved = page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' &&
        (response.request().postData() ?? '').includes('Texto editado'),
    );
    await draft.getByLabel('Mensaje').fill('Texto editado a mano para A');
    await bodySaved;
    await expect(draft.getByTestId('draft-save-status')).toHaveText(
      'Cambios guardados.',
    );
    await page.reload();
    await expect(draftOf(page, s.a).getByLabel('Asunto')).toHaveValue(
      'Solicitud de cotización urgente',
    );
    await expect(draftOf(page, s.a).getByLabel('Mensaje')).toHaveValue(
      'Texto editado a mano para A',
    );
  });

  test('changing the selection marks the drafts "la selección cambió" without overwriting; regenerating asks first and loses the edits', async ({
    page,
  }) => {
    const s = await setup(page, 'stale');
    await generate(page, s.runUrl);
    const draft = draftOf(page, s.a);
    await draft.getByLabel('Mensaje').fill('Mi texto editado');
    await expect(draft.getByTestId('draft-save-status')).toHaveText(
      'Cambios guardados.',
    );
    await expect(shown(page, 'selection-changed')).toHaveCount(0);

    // The owner moves the resin to B: A's resin draft has no reason to exist
    // any more, but nothing is rewritten until the owner says so.
    await page.goto(`${s.runUrl}/selection`);
    await page
      .locator('[data-testid="selection-item"][data-position="1"]:visible')
      .getByRole('combobox')
      .selectOption(s.resinB.publicationId);
    await expect(shown(page, 'save-status')).toContainText('Cambios guardados');
    await page.goto(`${s.runUrl}/drafts`);
    await expect(shown(page, 'selection-changed')).toHaveCount(3);
    await expect(draftOf(page, s.a).getByLabel('Mensaje')).toHaveValue(
      'Mi texto editado',
    );
    await expect(shown(page, 'selection-changed-note').first()).toContainText(
      'se pierden tus ediciones',
    );

    // Cancelling keeps everything.
    await page.getByRole('button', { name: 'Regenerar borradores' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('se pierden las ediciones');
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await expect(draftOf(page, s.a).getByLabel('Mensaje')).toHaveValue(
      'Mi texto editado',
    );

    // Confirming regenerates from the current selection: B has two items now
    // and A has none, so it no longer has a draft.
    await page.getByRole('button', { name: 'Regenerar borradores' }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Regenerar y perder mis ediciones' })
      .click();
    await expect(shown(page, 'draft')).toHaveCount(2);
    await expect(draftOf(page, s.b)).toContainText('2 ítems');
    await expect(draftOf(page, s.a)).toHaveCount(0);
    await expect(shown(page, 'selection-changed')).toHaveCount(0);
  });

  test('without a selection or with nothing assigned it explains why instead of generating', async ({
    page,
  }) => {
    const a = await seedSupplier('Proveedor A');
    const { listId } = await comparableList(page, 'nodraft', [
      {
        description: 'Guantes',
        quantity: '1',
        unit: 'caja',
        search: noResults('Guantes'),
      },
      {
        description: 'Resina',
        quantity: '1',
        unit: 'caja',
        search: storedSearch('Resina', [
          variantGroup('Resina', [offer({ supplier: a, title: 'Resina' })]),
        ]),
      },
    ]);
    await compareVersion(page, listId);
    const runUrl = page.url();
    await page.goto(`${runUrl}/selection`);
    await expect(shown(page, 'no-selection')).toBeVisible();
    await page.goto(`${runUrl}/drafts`);
    await page.getByRole('button', { name: 'Generar borradores' }).click();
    await expect(shown(page, 'list-error')).toContainText(
      'Primero elige una estrategia',
    );
    await expect(
      page.getByRole('link', { name: 'Ir a la selección' }),
    ).toBeVisible();
    expect(await countRows('rfq_drafts', listId)).toBe(0);
  });
});

test.describe('HU-049 abrir en WhatsApp o correo', () => {
  test.beforeEach(async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await captureOpenedLinks(page);
  });

  test('nothing opens by itself; WhatsApp and e-mail open only on click with the draft text, say that DentSupply does not know if it was sent, and leave a private note', async ({
    page,
  }) => {
    const s = await setup(page, 'open');
    await generate(page, s.runUrl);
    const draft = draftOf(page, s.a);
    await draft.getByLabel('Mensaje').fill('Hola, solicito cotizar 2 cajas');
    await expect(draft.getByTestId('draft-save-status')).toHaveText(
      'Cambios guardados.',
    );

    // Ready, but untouched: nothing opened, nothing recorded.
    await expect(draft.getByTestId('draft-channels')).toBeVisible();
    expect(await openedLinks(page)).toEqual([]);
    await expect(draft.getByTestId('opens-log')).toHaveCount(0);
    await expect(draft.getByTestId('open-notice')).toHaveText('');

    await draft.getByRole('button', { name: 'Abrir en WhatsApp' }).click();
    await expect(draft.getByTestId('open-notice')).toContainText(
      'DentSupply no sabe si el mensaje se envió',
    );
    await expect(draft.getByTestId('open-notice')).toContainText(
      'Revisa el mensaje y envíalo desde WhatsApp',
    );
    expect(await openedLinks(page)).toEqual([
      `https://wa.me/56911112222?text=${encodeURIComponent('Hola, solicito cotizar 2 cajas')}`,
    ]);
    await expect(draft.getByTestId('opens-log')).toContainText(
      /abriste WhatsApp el \d/,
    );

    await draft.getByRole('button', { name: 'Abrir en correo' }).click();
    await expect.poll(() => openedLinks(page)).toHaveLength(2);
    const links = await openedLinks(page);
    expect(links[1]).toMatch(
      /^mailto:ventas@a\.example\.test\?subject=Solicitud%20de%20cotizaci%C3%B3n&body=/,
    );

    // The note is private and survives coming back; it is never "sent".
    await page.reload();
    const again = draftOf(page, s.a).getByTestId('opens-log');
    await expect(again).toContainText('abriste WhatsApp el');
    await expect(again).toContainText('abriste Correo el');
    await expect(again).toContainText('no se comparte con el proveedor');
    expect(await page.locator('main').innerText()).not.toMatch(
      /\b(enviado|enviada|recibido)\b/i,
    );
  });

  test('several numbers of the same channel: the user chooses before anything opens', async ({
    page,
  }) => {
    const s = await setup(page, 'several');
    await generate(page, s.runUrl);
    const draft = draftOf(page, s.b);
    const open = draft.getByRole('button', { name: 'Abrir en WhatsApp' });
    await expect(open).toBeDisabled();
    await expect(draft.getByText('Elige el número de WhatsApp')).toBeVisible();
    await draft.getByLabel('56955556666').check();
    await expect(open).toBeEnabled();
    expect(await openedLinks(page)).toEqual([]);
    await open.click();
    await expect(draft.getByTestId('open-notice')).toContainText('no sabe si');
    const [link] = await openedLinks(page);
    expect(link).toMatch(/^https:\/\/wa\.me\/56955556666\?text=/);
  });

  test('a supplier without WhatsApp nor e-mail shows its other channels and "Copiar texto", inventing nothing', async ({
    page,
  }) => {
    const s = await setup(page, 'others');
    await generate(page, s.runUrl);
    const draft = draftOf(page, s.c);
    await expect(draft.getByTestId('no-messaging')).toContainText(
      'no tiene un WhatsApp ni un correo registrados',
    );
    await expect(
      draft.getByRole('button', { name: 'Abrir en WhatsApp' }),
    ).toHaveCount(0);
    await expect(
      draft.getByRole('button', { name: 'Abrir en correo' }),
    ).toHaveCount(0);
    await expect(
      draft.getByRole('button', { name: /Abrir teléfono/ }),
    ).toBeVisible();
    await expect(
      draft.getByRole('button', { name: /Abrir página del producto/ }),
    ).toBeVisible();

    // Copy puts subject and body on the clipboard.
    await draft.getByRole('button', { name: 'Copiar texto' }).click();
    await expect(draft.getByTestId('copy-status')).toContainText(
      'Texto copiado',
    );
    const subject = await draft.getByLabel('Asunto').inputValue();
    const body = await draft.getByLabel('Mensaje').inputValue();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      `${subject}\n\n${body}`,
    );
    expect(await openedLinks(page)).toEqual([]);

    await draft.getByRole('button', { name: /Abrir teléfono/ }).click();
    await expect.poll(() => openedLinks(page)).toEqual(['tel:56223456789']);
  });

  test('a text too long for a link warns, offers to copy it and open the channel without text, and opens nothing before that', async ({
    page,
  }) => {
    const s = await setup(page, 'long');
    await generate(page, s.runUrl);
    const draft = draftOf(page, s.a);
    const long = 'Solicito cotizar. '.repeat(200);
    await draft.getByLabel('Mensaje').fill(long);
    await expect(draft.getByTestId('draft-save-status')).toHaveText(
      'Cambios guardados.',
    );

    const open = draft.getByRole('button', { name: 'Abrir en WhatsApp' });
    await open.click();
    const warning = draft.getByTestId('too-long');
    await expect(warning).toContainText('puede cortarse');
    await expect(warning).toBeFocused();
    expect(await openedLinks(page)).toEqual([]);
    await expect(draft.getByTestId('opens-log')).toHaveCount(0);

    // Cancelling opens nothing and returns to the button.
    await warning.getByRole('button', { name: 'Cancelar' }).click();
    await expect(warning).toHaveCount(0);
    await expect(open).toBeFocused();
    expect(await openedLinks(page)).toEqual([]);

    await open.click();
    await draft
      .getByRole('button', { name: /Copiar texto y abrir WhatsApp sin texto/ })
      .click();
    await expect(draft.getByTestId('opens-log')).toContainText(
      'abriste WhatsApp (sin texto) el',
    );
    expect(await openedLinks(page)).toEqual(['https://wa.me/56911112222']);
    const subject = await draft.getByLabel('Asunto').inputValue();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      `${subject}\n\n${long}`,
    );
  });

  test('another user cannot reach the channels nor the note of a draft', async ({
    page,
    browser,
  }) => {
    const s = await setup(page, 'private');
    await generate(page, s.runUrl);
    const drafts = (await (
      await page.request.get(
        `/api/lists/${s.listId}/comparisons/${s.runUrl.split('/').pop()}/drafts`,
      )
    ).json()) as { drafts: { id: string }[] };
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    const { signedInUser } = await import('./support/app');
    await signedInUser(otherPage, 'intruder');
    const path = `/api/lists/${s.listId}/comparisons/${s.runUrl.split('/').pop()}/drafts/${drafts.drafts[0]!.id}`;
    expect((await otherPage.request.get(path)).status()).toBe(404);
    expect((await otherPage.request.get(`${path}/channels`)).status()).toBe(
      404,
    );
    await other.close();
  });
});
