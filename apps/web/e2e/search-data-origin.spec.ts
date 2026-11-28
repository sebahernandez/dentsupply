import { signedInUser } from './support/app';
import { setSourceKind } from './support/db';
import { SEARCH, SOURCES } from './support/search-seed';
import {
  expect,
  offerTitled,
  runSearchCapturing,
  test,
} from './support/search';

// HU-042: the only source-derived label of an offer is where its data comes
// from. Nothing says who pays, who is subscribed or who is an associate.

const FORBIDDEN = /suscri|patrocin|destacad|premium|asociad|pagan|pago/i;

test.describe('HU-042 origen del dato en la búsqueda', () => {
  // This test flips the kind of one seeded source for its own duration; the
  // origin is the only thing the kind changes in a search.
  test.describe.configure({ mode: 'serial' });

  test('Sin distinción visual del pago: cada oferta dice de dónde viene el dato y nada más', async ({
    page,
  }) => {
    await signedInUser(page, 'origin');
    await setSourceKind(SOURCES.late, 'PUBLIC');
    try {
      await page.goto('/search');
      const body = await runSearchCapturing(page, SEARCH.ionoseal);

      // The API sends the origin and neither the supplier kind nor anything paid.
      const parsed = JSON.parse(body) as {
        results: { offers: Record<string, unknown>[] }[];
      };
      const offers = parsed.results.flatMap((group) => group.offers);
      expect(offers.length).toBeGreaterThan(1);
      expect(new Set(offers.map((o) => o.dataOrigin))).toEqual(
        new Set(['SUPPLIER_STORE', 'PUBLIC_SITE']),
      );
      expect(body).not.toMatch(/"(ASSOCIATE|EXTERNAL)"/);
      expect(body).not.toMatch(
        /subscri|suscri|sponsor|patrocin|featured|destacad/i,
      );

      // The card shows the label of each origin.
      const store = offerTitled(page, SEARCH.exactTitle);
      await expect(store.getByTestId('data-origin')).toHaveText(
        'Datos de la tienda del proveedor',
      );
      const publicSite = offerTitled(page, SEARCH.lateTitle);
      await expect(publicSite.getByTestId('data-origin')).toHaveText(
        'Datos públicos del sitio',
      );

      // And nothing about payment, in any card.
      const cards = page.locator('[data-testid="offer"]:visible');
      const texts = await cards.allTextContents();
      expect(texts.length).toBeGreaterThan(1);
      for (const text of texts) expect(text).not.toMatch(FORBIDDEN);
      // No sponsored or featured placement on the page.
      await expect(page.getByText(/patrocinad|destacad/i)).toHaveCount(0);
    } finally {
      await setSourceKind(SOURCES.late, 'FILE_IMPORT');
    }
  });
});
