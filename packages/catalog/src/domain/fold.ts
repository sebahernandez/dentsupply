/**
 * Folds text for case- and accent-insensitive matching: NFKD, accents removed,
 * lowercase, every run of non letter/digit characters collapsed to one space.
 */
export function foldKey(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
