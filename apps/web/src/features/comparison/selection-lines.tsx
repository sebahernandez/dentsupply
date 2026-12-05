import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { displayQuantity } from '@/features/lists/labels';
import type {
  ComparisonItem,
  ComparisonOffer,
  SelectionLine,
} from '@/lib/api/types';
import {
  OTHER_CURRENCY_LABEL,
  SELECTION_FIXED_QUANTITIES,
  formatClp,
} from './labels';
import { ChosenOffer } from './offer-lines';

const UNASSIGNED = '';

/** Offers the owner may assign: the ones that took part in the run. */
export const isAssignable = (offer: ComparisonOffer) =>
  offer.status !== 'OTHER_CURRENCY';

function optionLabel(offer: ComparisonOffer): string {
  const price =
    offer.cost !== null
      ? formatClp(offer.cost)
      : offer.status === 'UNIT_NOT_COMPARABLE'
        ? 'unidad no comparable'
        : 'precio por consultar';
  return `${offer.supplierName} · ${offer.title ?? 'Publicación sin título'} · ${price}`;
}

function suggestionText(
  item: ComparisonItem,
  line: SelectionLine,
): string | null {
  if (line.suggestedPublicationId === null) return 'Sin asignar';
  const offer = item.offers.find(
    (o) => o.publicationId === line.suggestedPublicationId,
  );
  return offer ? optionLabel(offer) : null;
}

function SelectionItem({
  item,
  line,
  busy,
  onSet,
  onRevert,
}: {
  item: ComparisonItem;
  line: SelectionLine;
  busy: boolean;
  onSet: (itemId: string, publicationId: string | null) => void;
  onRevert: (itemId: string) => void;
}) {
  const selectId = `selection-offer-${item.itemId}`;
  const assignable = item.offers.filter(isAssignable);
  const otherCurrency = item.offers.length - assignable.length;
  const quantity = displayQuantity(item.quantity);
  return (
    <li
      className="grid gap-2.5 rounded-xl border p-3"
      data-testid="selection-item"
      data-position={item.position}
      data-adjusted={line.adjusted ? 'true' : 'false'}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-medium break-words">
          <span className="mr-2 text-xs font-normal text-muted-foreground">
            #{item.position}
          </span>
          {item.description}
        </h3>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="secondary" data-testid="item-quantity">
            Cantidad: {quantity}
            {item.unit ? ` ${item.unit}` : ''}
          </Badge>
          {line.adjusted ? (
            <Badge variant="outline" data-testid="adjusted-mark">
              Ajustado manualmente
            </Badge>
          ) : null}
        </div>
      </div>
      <div className="grid gap-1.5">
        <label htmlFor={selectId} className="text-xs text-muted-foreground">
          Oferta para este ítem
        </label>
        <NativeSelect
          id={selectId}
          className="max-w-full"
          value={line.publicationId ?? UNASSIGNED}
          disabled={busy}
          onChange={(event) => onSet(item.itemId, event.target.value || null)}
        >
          <option value={UNASSIGNED}>Sin asignar</option>
          {assignable.map((offer) => (
            <option key={offer.publicationId} value={offer.publicationId}>
              {optionLabel(offer)}
            </option>
          ))}
        </NativeSelect>
        {assignable.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            Este ítem no tiene ofertas elegibles en esta comparación.
          </p>
        ) : null}
        {otherCurrency > 0 ? (
          <p className="text-xs text-muted-foreground">
            {otherCurrency} {otherCurrency === 1 ? 'oferta' : 'ofertas'}:{' '}
            {OTHER_CURRENCY_LABEL}.
          </p>
        ) : null}
      </div>
      <ChosenOffer line={line} item={item} />
      {line.adjusted ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span data-testid="suggestion">
            Sugerencia de la estrategia: {suggestionText(item, line)}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => onRevert(item.itemId)}
            aria-label={`Volver a la sugerencia en el ítem ${item.position}`}
          >
            Volver a la sugerencia
          </Button>
        </div>
      ) : null}
    </li>
  );
}

/** The editable lines of a selection: one offer (or none) for each item. */
export function SelectionLines({
  items,
  lines,
  busy,
  onSet,
  onRevert,
}: {
  items: ComparisonItem[];
  lines: SelectionLine[];
  busy: boolean;
  onSet: (itemId: string, publicationId: string | null) => void;
  onRevert: (itemId: string) => void;
}) {
  const byItem = new Map(lines.map((line) => [line.itemId, line] as const));
  return (
    <section className="grid gap-3" aria-labelledby="selection-lines-heading">
      <h2 id="selection-lines-heading" className="font-heading text-lg">
        Oferta por ítem
      </h2>
      <p
        className="text-xs text-muted-foreground"
        data-testid="fixed-quantities"
      >
        {SELECTION_FIXED_QUANTITIES}
      </p>
      <ul className="grid gap-3" aria-label="Ítems de la selección">
        {items.map((item) => {
          const line = byItem.get(item.itemId);
          return line ? (
            <SelectionItem
              key={item.itemId}
              item={item}
              line={line}
              busy={busy}
              onSet={onSet}
              onRevert={onRevert}
            />
          ) : null;
        })}
      </ul>
    </section>
  );
}
