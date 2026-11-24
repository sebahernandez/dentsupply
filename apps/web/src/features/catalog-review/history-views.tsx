import { Badge } from '@/components/ui/badge';
import type {
  LinkHistoryEntry,
  PublicationReviewDetail,
} from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import { EvidenceView } from './evidence-view';
import { LEVEL_LABELS, ORIGIN_LABELS, OUTCOME_LABELS } from './labels';

export function describeLink(entry: {
  variant: { key: string } | null;
  level: LinkHistoryEntry['level'];
}): string {
  if (!entry.variant) return 'Sin clasificar (sin canónico)';
  return entry.level
    ? `${entry.variant.key} · coincidencia ${LEVEL_LABELS[entry.level].toLowerCase()}`
    : entry.variant.key;
}

/** The link in force now, with the evidence behind it. */
export function CurrentLink({
  detail,
}: {
  detail: Pick<PublicationReviewDetail, 'links' | 'matchState'>;
}) {
  const current = detail.links.find((link) => link.validTo === null) ?? null;
  return (
    <div className="grid gap-3" data-testid="current-link">
      {current ? (
        <>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{describeLink(current)}</span>
            <Badge
              variant={current.origin === 'MANUAL' ? 'default' : 'secondary'}
            >
              {ORIGIN_LABELS[current.origin]}
            </Badge>
          </p>
          <EvidenceView
            evidence={current.evidence}
            rulesVersion={current.rulesVersion}
          />
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          Sin asociación vigente: la publicación aparece como «sin clasificar»,
          sin nivel de coincidencia.
        </p>
      )}
      {detail.matchState ? (
        <p className="text-xs text-muted-foreground">
          Última evaluación automática:{' '}
          {OUTCOME_LABELS[detail.matchState.outcome] ??
            detail.matchState.outcome}{' '}
          · {formatDateTime(detail.matchState.evaluatedAt)} · reglas{' '}
          {detail.matchState.rulesVersion}
        </p>
      ) : null}
    </div>
  );
}

/** Every link the publication has had, newest first. Never edited or deleted. */
export function LinkHistory({ links }: { links: LinkHistoryEntry[] }) {
  if (links.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Aún no hay asociaciones registradas.
      </p>
    );
  }
  return (
    <ol className="grid gap-3" aria-label="Historial de asociaciones">
      {links.map((link) => (
        <li
          key={link.id}
          className="grid gap-1.5 rounded-lg border p-3 text-sm"
          data-testid="link-history-entry"
          data-origin={link.origin}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{describeLink(link)}</span>
            <Badge variant={link.origin === 'MANUAL' ? 'default' : 'secondary'}>
              {ORIGIN_LABELS[link.origin]}
            </Badge>
            {link.validTo === null ? (
              <Badge variant="outline">Vigente</Badge>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            Desde {formatDateTime(link.validFrom)}
            {link.validTo ? ` hasta ${formatDateTime(link.validTo)}` : ''}
            {link.decidedBy ? ` · decidida por ${link.decidedBy.name}` : ''}
          </p>
          {link.reason ? (
            <p>
              <span className="text-muted-foreground">Motivo: </span>
              {link.reason}
            </p>
          ) : null}
          <details>
            <summary className="cursor-pointer text-xs text-muted-foreground">
              Ver evidencia
            </summary>
            <div className="pt-2">
              <EvidenceView
                evidence={link.evidence}
                rulesVersion={link.rulesVersion}
              />
            </div>
          </details>
        </li>
      ))}
    </ol>
  );
}
