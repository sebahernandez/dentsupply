import type { JsonValue } from '@/lib/api/types';
import { RULE_LABELS, fieldLabel } from './labels';

interface MatchedField {
  field: string;
  publicationValue: string;
  variantValue: string;
}

interface ParsedEvidence {
  rule: string | null;
  matchedFields: MatchedField[];
  unconfirmed: string[];
  decision: string | null;
}

const isRecord = (value: unknown): value is Record<string, JsonValue> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads matcher or manual evidence defensively: the shape is versioned. */
export function parseEvidence(evidence: JsonValue): ParsedEvidence {
  const source = isRecord(evidence) ? evidence : {};
  const matchedFields = Array.isArray(source.matchedFields)
    ? source.matchedFields.flatMap((entry): MatchedField[] =>
        isRecord(entry) && typeof entry.field === 'string'
          ? [
              {
                field: entry.field,
                publicationValue: String(entry.publicationValue ?? ''),
                variantValue: String(entry.variantValue ?? ''),
              },
            ]
          : [],
      )
    : [];
  return {
    rule: typeof source.rule === 'string' ? source.rule : null,
    matchedFields,
    unconfirmed: Array.isArray(source.unconfirmed)
      ? source.unconfirmed.map(String)
      : [],
    decision: typeof source.decision === 'string' ? source.decision : null,
  };
}

/** The reason a publication is linked: rule, matched fields and gaps. */
export function EvidenceView({
  evidence,
  rulesVersion,
}: {
  evidence: JsonValue;
  rulesVersion: string;
}) {
  const parsed = parseEvidence(evidence);
  return (
    <div className="grid gap-3 text-sm" data-testid="evidence">
      <p>
        <span className="text-muted-foreground">Regla: </span>
        <span className="font-medium">
          {parsed.rule
            ? (RULE_LABELS[parsed.rule] ?? parsed.rule)
            : 'Sin regla'}
        </span>
      </p>
      {parsed.matchedFields.length > 0 ? (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Campos que coinciden</caption>
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th scope="col" className="py-1 pr-3 font-medium">
                Campo
              </th>
              <th scope="col" className="py-1 pr-3 font-medium">
                Publicación
              </th>
              <th scope="col" className="py-1 font-medium">
                Variante canónica
              </th>
            </tr>
          </thead>
          <tbody>
            {parsed.matchedFields.map((field) => (
              <tr key={field.field} className="border-b last:border-0">
                <td className="py-1 pr-3">{fieldLabel(field.field)}</td>
                <td className="py-1 pr-3 break-words">
                  {field.publicationValue}
                </td>
                <td className="py-1 break-words">{field.variantValue}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {parsed.unconfirmed.length > 0 ? (
        <p>
          <span className="text-muted-foreground">
            Atributos sin confirmar:{' '}
          </span>
          {parsed.unconfirmed.map(fieldLabel).join(', ')}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Versión de las reglas: {rulesVersion}
      </p>
    </div>
  );
}
