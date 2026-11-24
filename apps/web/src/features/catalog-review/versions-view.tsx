import type { JsonValue, PublicationReviewDetail } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';

type Version = PublicationReviewDetail['versions'][number];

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
