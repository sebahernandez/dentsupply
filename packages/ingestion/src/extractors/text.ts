import { buildExtractedItem } from '../domain/item-builder.js';
import type { ExtractedItem } from '../domain/item.js';
import { IngestionFailure } from '../domain/failures.js';
import { MAX_ITEMS } from '../domain/limits.js';
import { parseTextLine } from '../domain/line-parser.js';
import type { LowConfidenceWord } from '../domain/reasons.js';
import type { ItemLocation } from '../domain/item.js';

/**
 * One line of text (pasted, from a PDF or from OCR) as an item. The original
 * line is kept exactly as read; brand and code are never inferred.
 */
export function itemFromLine(
  rawLine: string,
  location: ItemLocation,
  lowConfidenceWords?: LowConfidenceWord[],
): ExtractedItem {
  const parsed = parseTextLine(rawLine);
  return buildExtractedItem({
    description: parsed.description,
    quantity: parsed.quantity,
    quantityIssue: parsed.quantityIssue,
    ambiguousText: parsed.ambiguousText,
    unitText: parsed.unitText,
    brand: null,
    code: null,
    evidence: { rawText: rawLine.trim(), location },
    nonItemText: parsed.description,
    ...(lowConfidenceWords ? { lowConfidenceWords } : {}),
  });
}

/**
 * Pasted text: every line with content is an item and keeps its physical line
 * number (blank lines are skipped but still counted).
 */
export function extractTextItems(text: string): ExtractedItem[] {
  const items: ExtractedItem[] = [];
  text.split(/\r\n|\r|\n/).forEach((line, index) => {
    if (line.trim() === '') return;
    items.push(itemFromLine(line, { type: 'LINE', line: index + 1 }));
    if (items.length > MAX_ITEMS) throw new IngestionFailure('TOO_MANY_ITEMS');
  });
  return items;
}
