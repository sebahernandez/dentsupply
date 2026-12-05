import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import type {
  AlternativeResult,
  SearchOffer,
  UnclassifiedResult,
  VariantResult,
} from '@/lib/api/types';
import { ALTERNATIVES_WARNING } from './labels';
import { OfferCard } from './offer-card';

function AttributeBadges({
  attributes,
}: {
  attributes: VariantResult['attributes'];
}) {
  if (attributes.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Atributos clínicos">
      {attributes.map((attribute) => (
        <li key={attribute.key}>
          <Badge variant="outline">
            {attribute.label}: {attribute.value}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

/** A canonical product variant with every offer that is linked to it. */
export function VariantGroup({
  group,
  canReport,
  renderActions,
}: {
  group: VariantResult | AlternativeResult;
  canReport: boolean;
  renderActions?: (offer: SearchOffer) => ReactNode;
}) {
  return (
    <article
      className="grid gap-3 rounded-xl border p-4"
      data-testid={group.kind === 'ALTERNATIVE' ? 'alternative' : 'variant'}
      aria-label={group.name}
    >
      <header className="grid gap-1.5">
        <h3 className="font-heading text-base font-medium">{group.name}</h3>
        <p className="text-sm text-muted-foreground">
          {group.brand.name} · {group.category.name}
        </p>
        <AttributeBadges attributes={group.attributes} />
      </header>
      <ul className="grid gap-3" aria-label={`Ofertas de ${group.name}`}>
        {group.offers.map((offer) => (
          <OfferCard
            key={offer.publicationId}
            offer={offer}
            canReport={canReport}
            actions={renderActions?.(offer)}
          />
        ))}
      </ul>
    </article>
  );
}

/** A publication with no canonical product: "sin clasificar", no level. */
export function UnclassifiedGroup({
  group,
  canReport,
  renderActions,
}: {
  group: UnclassifiedResult;
  canReport: boolean;
  renderActions?: (offer: SearchOffer) => ReactNode;
}) {
  const title = group.title ?? 'Publicación sin título';
  return (
    <article
      className="grid gap-3 rounded-xl border p-4"
      data-testid="unclassified"
      aria-label={title}
    >
      <header className="grid gap-1">
        <h3 className="font-heading text-base font-medium break-words">
          {title}
        </h3>
        {group.brand ? (
          <p className="text-sm text-muted-foreground">{group.brand.name}</p>
        ) : null}
      </header>
      <ul className="grid gap-3" aria-label={`Ofertas de ${title}`}>
        {group.offers.map((offer) => (
          <OfferCard
            key={offer.publicationId}
            offer={offer}
            canReport={canReport}
            actions={renderActions?.(offer)}
          />
        ))}
      </ul>
    </article>
  );
}

/** Alternatives apart from the matches, always with the warning (HU-004). */
export function AlternativesSection({
  items,
  canReport,
  renderActions,
}: {
  items: AlternativeResult[];
  canReport: boolean;
  renderActions?: (offer: SearchOffer) => ReactNode;
}) {
  if (items.length === 0) return null;
  return (
    <section
      className="grid gap-3"
      aria-labelledby="alternatives-heading"
      data-testid="alternatives"
    >
      <h2 id="alternatives-heading" className="font-heading text-lg">
        Alternativas
      </h2>
      <p
        className="rounded-md border border-amber-500/60 bg-amber-500/10 p-3 text-sm"
        data-testid="alternatives-warning"
      >
        {ALTERNATIVES_WARNING}
      </p>
      <div className="grid gap-3">
        {items.map((item) => (
          <VariantGroup
            key={item.id}
            group={item}
            canReport={canReport}
            renderActions={renderActions}
          />
        ))}
      </div>
    </section>
  );
}
