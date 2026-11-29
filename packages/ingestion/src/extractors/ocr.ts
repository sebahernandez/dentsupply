import type { ExtractedItem } from '../domain/item.js';
import { OCR_CONFIDENCE_THRESHOLD } from '../domain/limits.js';
import type { LowConfidenceWord } from '../domain/reasons.js';
import type { OcrPage } from '../ports/index.js';
import { itemFromLine } from './text.js';

/** A token worth judging: it has at least one letter or digit. */
const hasSubstance = (text: string) => /[\p{L}\p{N}]/u.test(text);

/**
 * Items of one OCR page: every recognized line is an item. Words read below
 * the confidence threshold mark the item as doubtful and are listed so they
 * can be highlighted (HU-018, HU-019).
 */
export function itemsFromOcrPage(
  page: OcrPage,
  pageNumber: number,
  threshold = OCR_CONFIDENCE_THRESHOLD,
): ExtractedItem[] {
  const items: ExtractedItem[] = [];
  for (const line of page.lines) {
    const text = line.text.replace(/\s+/g, ' ').trim();
    if (text === '') continue;
    const low: LowConfidenceWord[] = line.words
      .filter((word) => hasSubstance(word.text) && word.confidence < threshold)
      .map((word) => ({
        text: word.text,
        confidence: Math.round(word.confidence),
      }));
    items.push(
      itemFromLine(
        text,
        {
          type: 'OCR',
          page: pageNumber,
          box: line.box,
          pageWidth: page.width,
          pageHeight: page.height,
        },
        low,
      ),
    );
  }
  return items;
}
