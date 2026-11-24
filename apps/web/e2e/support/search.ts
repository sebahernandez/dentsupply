import {
  test as base,
  expect,
  type Locator,
  type Page,
} from '@playwright/test';

/** A different, valid client address per test: the anonymous quota is per network. */
export function uniqueIp(): string {
  const octet = () => Math.floor(Math.random() * 254) + 1;
  return `10.${octet()}.${octet()}.${octet()}`;
}

// Every test searches from its own address. The web server forwards the last
// X-Forwarded-For entry it receives (no proxy in front of it in e2e) and the
// API trusts the loopback web server, so the 10 searches per network and day
// of HU-001 are never shared between tests or between runs.
export const test = base.extend({
  extraHTTPHeaders: async ({}, provide) => {
    await provide({ 'x-forwarded-for': uniqueIp() });
  },
});

export { expect };

/** Next.js keeps previous routes mounted but hidden: only look at what shows. */
export const shown = (page: Page, testId: string): Locator =>
  page.locator(`[data-testid="${testId}"]:visible`);

/** Types a query in the visible search box and submits it. */
export async function runSearch(page: Page, text: string): Promise<void> {
  const form = page.locator('form[role="search"]:visible');
  await form.getByLabel('Buscar insumos').fill(text);
  await form.getByRole('button', { name: 'Buscar', exact: true }).click();
}

/** Offer card by (part of) its title. */
export const offerTitled = (page: Page, title: string): Locator =>
  page.locator('[data-testid="offer"]:visible', { hasText: title });

/** The group cards (variants and unclassified) of the results, in order. */
export const resultGroups = (page: Page): Locator =>
  page.locator(
    'article[data-testid="variant"]:visible, article[data-testid="unclassified"]:visible',
  );

export async function openDetail(offer: Locator): Promise<void> {
  await offer.getByRole('button', { name: 'Ver detalle y contacto' }).click();
  await expect(offer.getByTestId('offer-detail')).toBeVisible();
}

/**
 * Runs a search and returns the raw text of the API answer. Professionals and
 * visitors must never receive stock quantities or free text about stock.
 */
export async function runSearchCapturing(
  page: Page,
  text: string,
): Promise<string> {
  const answer = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/search') &&
      response.request().method() === 'POST',
  );
  await runSearch(page, text);
  return (await answer).text();
}

/** The search answer carries no quantity key, on purpose (HU-035). */
export function expectNoStockQuantityInJson(body: string): void {
  expect(body).not.toContain('stockQuantity');
  expect(body).not.toContain('stockReported');
}

/** The offer shows no exact quantity (HU-035). */
export async function expectNoQuantityShown(offer: Locator): Promise<void> {
  await expect(offer).not.toContainText('Cantidad');
  await expect(offer).not.toContainText(/\(\d+\)/);
}
