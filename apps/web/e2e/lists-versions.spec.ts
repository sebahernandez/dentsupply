import { expect, test, type Page } from '@playwright/test';
import { WEB_ORIGIN, signedInUser } from './support/app';
import {
  listStatus,
  searchRecord,
  seedList,
  setVersionSearch,
  versionSearchStatus,
} from './support/lists';
import { SEARCH } from './support/search-seed';
import { shown } from './support/search';

// HU-021 (the offer search of a confirmed version runs in the background and
// the screen follows it), HU-022 (versions, new draft, read-only history).
// The worker does not run in this suite: its writes are simulated in the
// database (support/lists.ts); confirming, refreshing and every other action
// goes through the real UI and API.

const ITEMS = [
  { description: SEARCH.ionoseal, quantity: '2', unit: 'caja' },
  { description: SEARCH.vitrofill, quantity: '1' },
  { description: SEARCH.nothing, quantity: '5' },
];

const item = (page: Page, position: number) =>
  page.locator(
    `[data-testid="version-item"][data-position="${position}"]:visible`,
  );

async function confirmedList(page: Page, prefix: string) {
  const user = await signedInUser(page, prefix);
  const listId = await seedList(user.email, {
    status: 'READY_FOR_REVIEW',
    name: 'Pedido confirmado',
    items: ITEMS,
  });
  await page.goto(`/lists/${listId}`);
  await page.getByRole('button', { name: 'Confirmar lista completa' }).click();
  await expect(page).toHaveURL(new RegExp(`/lists/${listId}/versions/1$`));
  return { user, listId };
}

/** The worker finished: every item searched on the current catalog. */
async function finishSearch(page: Page, listId: string, searchedAt: Date) {
  await setVersionSearch(listId, 1, { status: 'DONE', searchedAt }, [
    {
      position: 1,
      status: 'DONE',
      search: await searchRecord(page, SEARCH.ionoseal, searchedAt),
      searchedAt,
    },
    {
      position: 2,
      status: 'DONE',
      search: await searchRecord(page, SEARCH.vitrofill, searchedAt),
      searchedAt,
    },
    {
      position: 3,
      status: 'DONE',
      search: await searchRecord(page, SEARCH.nothing, searchedAt),
      searchedAt,
    },
  ]);
}

test.describe('HU-021 búsqueda en segundo plano', () => {
  test('confirming does not wait for the search: the version opens with its search pending and follows it', async ({
    page,
  }) => {
    const { listId } = await confirmedList(page, 'bg');
    await expect(shown(page, 'search-status-label')).toHaveText(
      'Búsqueda en cola',
    );
    await expect(shown(page, 'search-progress')).toContainText(
      '0 de 3 ítems listos',
    );
    for (const position of [1, 2, 3]) {
      await expect(item(page, position)).toContainText('Búsqueda pendiente');
    }
    // A pending item is never "no results".
    await expect(page.getByText(/sin resultados/i)).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Actualizar resultados' }),
    ).toBeDisabled();

    // The worker starts and searches the first item.
    const first = new Date(Date.now() - 60_000);
    await setVersionSearch(listId, 1, { status: 'RUNNING' }, [
      {
        position: 1,
        status: 'DONE',
        search: await searchRecord(page, SEARCH.ionoseal, first),
        searchedAt: first,
      },
    ]);
    await expect(shown(page, 'search-status-label')).toHaveText(
      'Buscando ofertas',
    );
    await expect(shown(page, 'search-progress')).toContainText(
      '1 de 3 ítems listos',
    );
    await expect(
      item(page, 1).getByTestId('item-search-results'),
    ).toBeVisible();
    await expect(item(page, 2)).toContainText('Búsqueda pendiente');

    // Everything done: the screen changes by itself.
    await finishSearch(page, listId, new Date());
    await expect(shown(page, 'search-done')).toBeVisible();
    await expect(shown(page, 'search-status-label')).toHaveText(
      'Resultados al día',
    );
    await expect(
      page.getByRole('button', { name: 'Actualizar resultados' }),
    ).toBeEnabled();
  });

  test('results use the same offer components as the search screen; "sin resultados" only where the search ran and found nothing', async ({
    page,
  }) => {
    const { listId } = await confirmedList(page, 'results');
    await finishSearch(page, listId, new Date());
    await expect(shown(page, 'search-done')).toBeVisible();

    await item(page, 1)
      .getByRole('button', { name: /Ver resultados/ })
      .click();
    const offer = item(page, 1).locator('[data-testid="offer"]').first();
    await expect(offer).toBeVisible();
    // HU-004 classification, source and freshness, exactly as in the search.
    await expect(offer.getByTestId('level')).toBeVisible();
    await expect(offer).toContainText('Última verificación');
    await expect(offer).toContainText('Fuente');
    await offer.getByRole('button', { name: 'Ver detalle y contacto' }).click();
    await expect(offer.getByTestId('offer-detail')).toContainText('WhatsApp');
    // No ecommerce and no automatic request.
    await expect(
      page.getByRole('button', { name: /comprar|carrito|pagar|cotiz/i }),
    ).toHaveCount(0);

    await item(page, 2)
      .getByRole('button', { name: /Ver resultados/ })
      .click();
    await expect(item(page, 2).getByTestId('alternatives')).toContainText(
      'no son un equivalente clínico',
    );

    await expect(
      item(page, 3).getByTestId('item-search-no-results'),
    ).toContainText('Sin resultados');
    await expect(item(page, 1)).not.toContainText(/sin resultados/i);
    await expect(item(page, 2)).not.toContainText(/sin resultados/i);
  });

  test('a refresh keeps the previous results with their date and says it is updating; it replaces them when done', async ({
    page,
  }) => {
    const { listId } = await confirmedList(page, 'refresh');
    const old = new Date('2026-11-20T15:30:00.000Z');
    await finishSearch(page, listId, old);
    await expect(shown(page, 'search-done')).toBeVisible();

    // Refreshing a finished version searches every item again (real API: 202).
    const refresh = page.waitForResponse(
      (r) =>
        r.url().endsWith('/refresh-results') && r.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Actualizar resultados' }).click();
    expect((await refresh).status()).toBe(202);

    await expect(shown(page, 'search-progress')).toContainText(
      'Actualizando los resultados',
    );
    const updating = item(page, 1).getByTestId('item-search-updating');
    await expect(updating).toContainText('Actualizando…');
    await expect(updating).toContainText('20-11-2026');
    await expect(updating).toContainText('resultados anteriores');
    await updating
      .getByRole('button', { name: /Resultados anteriores/ })
      .click();
    await expect(
      item(page, 1).locator('[data-testid="offer"]').first(),
    ).toBeVisible();
    // An item whose previous search found nothing is still not "no results"
    // while it is being searched again.
    await expect(
      item(page, 3).getByTestId('item-search-updating'),
    ).toBeVisible();
    await expect(item(page, 3)).not.toContainText(/sin resultados/i);
    await expect(
      page.getByRole('button', { name: /Actualizar|Actualizando/ }),
    ).toBeDisabled();

    // A second refresh while it runs is refused by the API.
    const again = await page.request.post(
      `/api/lists/${listId}/versions/1/refresh-results`,
      {
        headers: { origin: WEB_ORIGIN },
        data: {},
      },
    );
    expect(again.status()).toBe(409);
    expect((await again.json()).code).toBe('SEARCH_IN_PROGRESS');

    // The worker finishes: new results replace the old ones, with a new date.
    const fresh = new Date();
    await finishSearch(page, listId, fresh);
    await expect(shown(page, 'search-done')).toBeVisible();
    await expect(
      item(page, 1).getByTestId('item-search-results'),
    ).toBeVisible();
    await expect(item(page, 1)).not.toContainText('20-11-2026');
    await expect(shown(page, 'item-search-updating')).toHaveCount(0);
  });

  test('a partial failure keeps what was found; failed items are never "no results" and retry searches only them', async ({
    page,
  }) => {
    const { listId } = await confirmedList(page, 'partial');
    const when = new Date('2026-11-21T10:00:00.000Z');
    await setVersionSearch(listId, 1, { status: 'PARTIAL', searchedAt: when }, [
      {
        position: 1,
        status: 'DONE',
        search: await searchRecord(page, SEARCH.ionoseal, when),
        searchedAt: when,
      },
      { position: 2, status: 'FAILED' },
      { position: 3, status: 'FAILED' },
    ]);
    await expect(shown(page, 'search-partial')).toContainText(
      'Pudimos buscar 1 de 3 ítems. 2 no se pudieron buscar',
    );
    await expect(
      item(page, 1).getByTestId('item-search-results'),
    ).toBeVisible();
    for (const position of [2, 3]) {
      await expect(
        item(page, position).getByTestId('item-search-failed'),
      ).toBeVisible();
      await expect(item(page, position)).not.toContainText(/sin resultados/i);
    }

    await page
      .getByRole('button', { name: 'Reintentar los que faltan' })
      .click();
    // Only the unfinished items go back to PENDING; the first keeps its result.
    await expect(
      item(page, 2).getByTestId('item-search-pending'),
    ).toBeVisible();
    await expect(
      item(page, 1).getByTestId('item-search-results'),
    ).toBeVisible();
    expect(await versionSearchStatus(listId, 1)).toBe('PENDING');
  });

  test('when the whole search fails the screen says so with a reference code and no technical detail, and the items are intact', async ({
    page,
  }) => {
    const { listId } = await confirmedList(page, 'failed');
    await setVersionSearch(
      listId,
      1,
      { status: 'FAILED', failureReference: 'LST-SEARCH01' },
      [1, 2, 3].map((position) => ({ position, status: 'FAILED' as const })),
    );
    await expect(shown(page, 'search-failed')).toContainText(
      'No pudimos buscar las ofertas',
    );
    await expect(shown(page, 'search-failure-reference')).toHaveText(
      'LST-SEARCH01',
    );
    await expect(shown(page, 'search-failed')).not.toContainText(
      /stack|exception|error:/i,
    );
    await expect(shown(page, 'version-item')).toHaveCount(3);
    await expect(item(page, 1)).toContainText(SEARCH.ionoseal);
    await expect(page.getByText(/sin resultados/i)).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Reintentar los que faltan' }),
    ).toBeEnabled();
  });

  test('confirming from two tabs at once leaves one version', async ({
    page,
  }) => {
    const user = await signedInUser(page, 'double');
    const listId = await seedList(user.email, {
      status: 'READY_FOR_REVIEW',
      items: ITEMS,
    });
    const post = () =>
      page.request.post(`/api/lists/${listId}/confirm`, {
        headers: { origin: WEB_ORIGIN },
        data: {},
      });
    const answers = await Promise.all([post(), post()]);
    expect(answers.map((a) => a.status()).sort()).toEqual([201, 409]);
    const versions = await (
      await page.request.get(`/api/lists/${listId}/versions`)
    ).json();
    expect(versions.versions).toHaveLength(1);
    expect(await listStatus(listId)).toBe('CONFIRMED');
  });
});

test.describe('HU-022 versiones', () => {
  test('a new version is a draft from the last one; the old version stays intact; only one draft at a time', async ({
    page,
  }) => {
    const { listId } = await confirmedList(page, 'versions');
    const when = new Date('2026-11-21T10:00:00.000Z');
    await finishSearch(page, listId, when);
    await expect(shown(page, 'search-done')).toBeVisible();

    await page.getByRole('button', { name: 'Crear nueva versión' }).click();
    await expect(page).toHaveURL(new RegExp(`/lists/${listId}$`));
    await expect(shown(page, 'draft-of-version')).toContainText('versión 1');
    await expect(shown(page, 'list-item')).toHaveCount(3);
    expect(await listStatus(listId)).toBe('READY_FOR_REVIEW');

    // Edit the draft and confirm it as version 2.
    await page.getByRole('button', { name: 'Editar el ítem 3' }).click();
    const quantity = page
      .getByRole('group', { name: 'Editar el ítem 3' })
      .getByLabel('Cantidad');
    await quantity.fill('9');
    await quantity.blur();
    await expect(shown(page, 'item-saved')).toBeVisible();

    // A second "new version" request goes to the existing draft (API: 200).
    const again = await page.request.post(`/api/lists/${listId}/versions`, {
      headers: { origin: WEB_ORIGIN },
      data: {},
    });
    expect(again.status()).toBe(200);
    expect((await again.json()).created).toBe(false);

    await page
      .getByRole('button', { name: 'Confirmar lista completa' })
      .click();
    await expect(page).toHaveURL(new RegExp(`/lists/${listId}/versions/2$`));
    await expect(shown(page, 'version-number')).toHaveText('Versión 2');

    // The list shows both versions; version 1 is intact with its results.
    const nav = shown(page, 'versions-nav');
    await expect(nav.getByRole('link')).toHaveCount(2);
    await nav.getByRole('link', { name: /Versión 1/ }).click();
    await expect(page).toHaveURL(new RegExp(`/lists/${listId}/versions/1$`));
    await expect(shown(page, 'version-number')).toHaveText('Versión 1');
    await expect(
      item(page, 1).getByTestId('item-search-results'),
    ).toBeVisible();
    await expect(item(page, 3)).toContainText('5');
    await expect(shown(page, 'read-only-note')).toBeVisible();

    // "Mis listas" counts the versions.
    await page.goto('/lists');
    await expect(shown(page, 'list-row').first()).toContainText('2 versiones');
  });

  test('a draft that exists is reachable from the versions page, and deleting the list removes every version', async ({
    page,
  }) => {
    const { listId } = await confirmedList(page, 'delete');
    await page.getByRole('button', { name: 'Crear nueva versión' }).click();
    await expect(page).toHaveURL(new RegExp(`/lists/${listId}$`));
    await page.goto(`/lists/${listId}/versions/1`);
    await expect(
      page.getByRole('link', { name: 'Ir al borrador' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Crear nueva versión' }),
    ).toHaveCount(0);

    await page.goto(`/lists/${listId}`);
    await page
      .getByRole('button', { name: 'Eliminar lista', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Eliminar lista', exact: true })
      .last()
      .click();
    await expect(page).toHaveURL(/\/lists$/);
    await expect(page.getByTestId('lists-empty')).toBeVisible();
    expect(
      (await page.request.get(`/api/lists/${listId}/versions/1`)).status(),
    ).toBe(404);
  });

  test('another user cannot open any version, and a version that does not exist is "not found"', async ({
    page,
    browser,
  }) => {
    const { listId } = await confirmedList(page, 'private');
    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await signedInUser(otherPage, 'curious');
    await otherPage.goto(`/lists/${listId}/versions/1`);
    await expect(
      otherPage.getByRole('heading', { name: 'Página no encontrada' }),
    ).toBeVisible();
    expect(
      (await otherPage.request.get(`/api/lists/${listId}/versions`)).status(),
    ).toBe(404);
    expect(
      (
        await otherPage.request.post(
          `/api/lists/${listId}/versions/1/refresh-results`,
          {
            headers: { origin: WEB_ORIGIN },
            data: {},
          },
        )
      ).status(),
    ).toBe(404);
    await other.close();

    await page.goto(`/lists/${listId}/versions/7`);
    await expect(
      page.getByRole('heading', { name: 'Página no encontrada' }),
    ).toBeVisible();
    await page.goto(`/lists/${listId}/versions/abc`);
    await expect(
      page.getByRole('heading', { name: 'Página no encontrada' }),
    ).toBeVisible();
  });
});
