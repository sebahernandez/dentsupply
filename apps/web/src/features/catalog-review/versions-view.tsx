import type { JsonValue, PublicationReviewDetail } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import { NO_PROVENANCE, SOURCE_KIND_LABELS } from './labels';

type Version = PublicationReviewDetail['versions'][number];

/**
 * Where a version came from. Every value is untrusted text: React escapes it
 * and the endpoint is never turned into a link.
 */
export function Provenance({
  provenance,
}: {
  provenance: Version['provenance'];
}) {
  if (provenance.sourceKind === null && provenance.mapperVersion === null) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="provenance">
        {NO_PROVENANCE}
      </p>
    );
  }
  const rows: [string, string | null][] = [
    [
      'Tipo de fuente',
      provenance.sourceKind
        ? (SOURCE_KIND_LABELS[provenance.sourceKind] ?? provenance.sourceKind)
        : null,
    ],
    ['Endpoint', provenance.endpoint],
    ['Versión de la API', provenance.apiVersion],
    [
      'Fecha de la solicitud',
      provenance.fetchedAt ? formatDateTime(provenance.fetchedAt) : null,
    ],
    ['Versión del mapper', provenance.mapperVersion],
  ];
  return (
    <dl
      className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2"
      aria-label="Procedencia"
      data-testid="provenance"
    >
      {rows.map(([label, value]) => (
        <div key={label} className="grid gap-0.5">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="break-all">{value ?? 'No declarado'}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Raw content as plain text. React escapes it: it is never parsed as HTML. */
export function rawAsText(raw: JsonValue): string {
  return JSON.stringify(raw, null, 2) ?? '';
}

/**
 * The immutable originals, read-only. There is deliberately no control that
 * edits them: corrections live in separate override fields.
 */
export function VersionsList({ versions }: { versions: Version[] }) {
  if (versions.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No hay versiones originales almacenadas.
      </p>
    );
  }
  return (
    <ol className="grid gap-3" aria-label="Versiones originales">
      {versions.map((version, index) => (
        <li
          key={version.id}
          className="grid gap-1.5 rounded-lg border p-3 text-sm"
          data-testid="version"
        >
          <p className="font-medium">
            {index === 0 ? 'Última versión' : 'Versión anterior'} ·{' '}
            {formatDateTime(version.createdAt)}
          </p>
          <p className="text-xs break-all text-muted-foreground">
            Sincronización {version.syncRunId} · huella {version.contentHash}
          </p>
          <Provenance provenance={version.provenance} />
          <details open={index === 0}>
            <summary className="cursor-pointer text-xs text-muted-foreground">
              Contenido original (solo lectura, como texto)
            </summary>
            <pre
              className="mt-2 max-h-80 overflow-auto rounded-md bg-muted p-3 text-xs break-words whitespace-pre-wrap"
              data-testid="raw-content"
            >
              {rawAsText(version.raw)}
            </pre>
          </details>
        </li>
      ))}
    </ol>
  );
}
