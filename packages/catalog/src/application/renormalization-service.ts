import { BrandDictionary } from '../domain/brand-dictionary.js';
import {
  normalizePublication,
  sameNormalization,
  withPriceReview,
} from '../domain/normalizer.js';
import type { CatalogStore } from './ports.js';

export interface RenormalizationResult {
  processed: number;
  changed: number;
}

/**
 * Recomputes the automatic normalization of stored publications from their
 * latest original content (HU-025), for example after the rules or the brand
 * dictionary changed. It never touches publication versions (the originals)
 * or manual overrides.
 */
export class RenormalizationService {
  constructor(
    private readonly deps: { store: CatalogStore; batchSize?: number },
  ) {}

  async renormalize(
    options: { sourceId?: string } = {},
  ): Promise<RenormalizationResult> {
    const { store } = this.deps;
    const limit = this.deps.batchSize ?? 200;
    const dictionary = new BrandDictionary(await store.listBrands());
    let cursor: string | null = null;
    const result: RenormalizationResult = { processed: 0, changed: 0 };

    for (;;) {
      const page = await store.listPublicationsAfter(
        cursor,
        limit,
        options.sourceId,
      );
      if (page.length === 0) break;
      await store.transaction(async (repo) => {
        for (const publication of page) {
          // The price review depends on the offer, not on the title: keep it.
          const next = withPriceReview(
            normalizePublication(
              { title: publication.title, brandRaw: publication.brandRaw },
              dictionary,
            ),
            publication.normalization.needsReview.includes('AMBIGUOUS_PRICE'),
          );
          result.processed += 1;
          if (!sameNormalization(publication.normalization, next)) {
            await repo.updateNormalization(publication.id, next);
            result.changed += 1;
          }
        }
      });
      cursor = page[page.length - 1]?.id ?? null;
    }
    return result;
  }
}
