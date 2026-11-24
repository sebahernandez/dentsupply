import Link from 'next/link';
import { Button } from '@/components/ui/button';
import type { QueueItem } from '@/lib/api/types';
import { formatDate } from '@/lib/format';
import { describeLink } from './history-views';
import { ORIGIN_LABELS } from './labels';
import { ReasonBadges } from './reason-badges';

export function QueueList({
  items,
  hasMore,
  loadingMore,
  onLoadMore,
}: {
  items: QueueItem[];
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
}) {
  if (items.length === 0) {
    return (
      <p className="rounded-lg border p-6 text-sm text-muted-foreground">
        No hay publicaciones señaladas para revisión.
      </p>
    );
  }
  return (
    <div className="grid gap-4">
      <ul className="grid gap-3" aria-label="Cola de revisión">
        {items.map((item) => (
          <li
            key={item.publicationId}
            className="grid gap-2 rounded-lg border p-4"
            data-testid="queue-row"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <Link
                href={`/catalog-review/${item.publicationId}`}
                className="font-medium underline-offset-4 hover:underline"
              >
                {item.title ?? 'Publicación sin título'}
              </Link>
              <span className="text-xs text-muted-foreground">
                Importada el {formatDate(item.firstImportedAt)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {item.supplierName} · {item.sourceName}
              {item.sku ? ` · SKU ${item.sku}` : ''}
              {item.brandRaw ? ` · Marca ${item.brandRaw}` : ''}
            </p>
            <ReasonBadges reasons={item.reasons} />
            {item.reportCount > 0 ? (
              <div className="grid gap-1 text-sm">
                <p className="text-xs text-muted-foreground">
                  Reportes de profesionales abiertos: {item.reportCount}
                </p>
                {item.reportComments.map((comment, index) => (
                  <blockquote
                    key={index}
                    className="border-l-2 pl-3 text-sm break-words"
                  >
                    {comment}
                  </blockquote>
                ))}
              </div>
            ) : null}
            <p className="text-xs text-muted-foreground">
              Asociación actual:{' '}
              {item.currentLink
                ? `${describeLink({
                    variant: item.currentLink.variantKey
                      ? { key: item.currentLink.variantKey }
                      : null,
                    level: item.currentLink.level,
                  })} (${ORIGIN_LABELS[item.currentLink.origin]})`
                : 'sin clasificar'}
            </p>
          </li>
        ))}
      </ul>
      {hasMore ? (
        <Button
          variant="outline"
          className="w-fit"
          onClick={onLoadMore}
          disabled={loadingMore}
        >
          {loadingMore ? 'Cargando…' : 'Cargar más'}
        </Button>
      ) : null}
    </div>
  );
}
