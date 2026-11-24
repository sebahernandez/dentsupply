import { foldKey } from './fold.js';

export interface BrandEntry {
  id: string;
  slug: string;
  name: string;
  aliases: readonly string[];
}

export interface ResolvedBrand {
  id: string;
  slug: string;
  name: string;
}

/**
 * In-memory brand dictionary. A raw brand matches when its folded form (case,
 * accents and punctuation ignored) equals the folded canonical name or one of
 * the folded aliases. Anything else is NOT guessed.
 */
export class BrandDictionary {
  private readonly byKey = new Map<string, ResolvedBrand>();

  constructor(entries: readonly BrandEntry[]) {
    for (const entry of entries) {
      const resolved = { id: entry.id, slug: entry.slug, name: entry.name };
      for (const text of [entry.name, ...entry.aliases]) {
        const key = foldKey(text);
        if (key === '') continue;
        const existing = this.byKey.get(key);
        // A key claimed by two different brands is ambiguous: match neither.
        if (existing && existing.id !== entry.id) {
          this.byKey.set(key, AMBIGUOUS);
        } else {
          this.byKey.set(key, resolved);
        }
      }
    }
  }

  resolve(raw: string | null | undefined): ResolvedBrand | null {
    if (typeof raw !== 'string') return null;
    const key = foldKey(raw);
    if (key === '') return null;
    const found = this.byKey.get(key);
    return found && found !== AMBIGUOUS ? found : null;
  }
}

const AMBIGUOUS: ResolvedBrand = { id: '', slug: '', name: '' };
