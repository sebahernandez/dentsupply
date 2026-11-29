import { Fragment } from 'react';
import type { ItemReasonView, ListItemView } from '@/lib/api/types';
import {
  NO_BRAND,
  NO_CODE,
  NO_QUANTITY,
  NO_UNIT,
  describeLocation,
  displayQuantity,
} from './labels';

const normalize = (word: string) =>
  word
    .toLocaleLowerCase('es-CL')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

/** The original text with the words read with low confidence highlighted. */
export function HighlightedText({
  text,
  words,
}: {
  text: string;
  words: string[];
}) {
  const doubtful = new Set(words.map(normalize).filter(Boolean));
  return (
    <>
      {text.split(/(\s+)/).map((part, index) =>
        doubtful.has(normalize(part)) ? (
          <mark
            key={index}
            className="rounded bg-amber-500/30 px-0.5"
            data-testid="doubtful-word"
          >
            {part}
          </mark>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  );
}

export function doubtfulWords(reasons: ItemReasonView[]): string[] {
  return reasons
    .filter((reason) => reason.code === 'LOW_OCR_CONFIDENCE')
    .flatMap((reason) => reason.detail?.words?.map((word) => word.text) ?? []);
}

function summarizeOriginal(original: NonNullable<ListItemView['original']>) {
  return [
    original.description || 'Sin descripción',
    displayQuantity(original.quantity) ?? NO_QUANTITY,
    original.unit ?? NO_UNIT,
    original.brand ?? NO_BRAND,
    original.code ?? NO_CODE,
  ].join(' · ');
}

/**
 * Where an item came from (HU-018) and what the extraction produced (HU-020):
 * the exact original text with its location, and the extracted values, which
 * stay visible next to the edited ones.
 */
export function ItemOrigin({ item }: { item: ListItemView }) {
  if (item.source === 'MANUAL') {
    return (
      <p className="text-xs text-muted-foreground" data-testid="item-origin">
        Agregado a mano: no tiene evidencia de origen.
      </p>
    );
  }
  return (
    <div
      className="grid gap-1 rounded-md bg-muted/50 p-2 text-xs"
      data-testid="item-origin"
    >
      {item.evidence ? (
        <p>
          <span className="font-medium">Texto original:</span>{' '}
          <q data-testid="item-raw-text">
            <HighlightedText
              text={item.evidence.rawText}
              words={doubtfulWords(item.reasons)}
            />
          </q>{' '}
          <span className="text-muted-foreground">
            ({describeLocation(item.evidence.location)})
          </span>
        </p>
      ) : null}
      {item.original ? (
        <p data-testid="item-extracted">
          <span className="font-medium">Extraído originalmente:</span>{' '}
          {summarizeOriginal(item.original)}
        </p>
      ) : null}
    </div>
  );
}
