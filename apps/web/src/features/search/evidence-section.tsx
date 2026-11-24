import { RULE_LABELS } from '@/features/catalog-review/labels';
import type { SearchOffer } from '@/lib/api/types';
import { evidenceFieldLabel } from './labels';

/** What the classification of an offer is based on (HU-004). */
export function EvidenceSection({ offer }: { offer: SearchOffer }) {
  const evidence = offer.evidence;
  if (!evidence) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="evidence">
        Esta oferta no tiene una clasificación: no hay evidencia que mostrar.
      </p>
    );
  }
  return (
    <div className="grid gap-2 text-sm" data-testid="evidence">
      <p>
        <span className="text-muted-foreground">Regla: </span>
        <span className="font-medium">
          {RULE_LABELS[evidence.rule] ?? evidence.rule}
        </span>
      </p>
      {evidence.matchedFields.length > 0 ? (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Datos comparados</caption>
          <thead>
            <tr className="border-b text-xs text-muted-foreground">
              <th scope="col" className="py-1 pr-3 font-medium">
                Dato
              </th>
              <th scope="col" className="py-1 pr-3 font-medium">
                En la oferta
              </th>
              <th scope="col" className="py-1 font-medium">
                En el producto
              </th>
            </tr>
          </thead>
          <tbody>
            {evidence.matchedFields.map((field) => (
              <tr key={field.field} className="border-b last:border-0">
                <th scope="row" className="py-1 pr-3 font-normal">
                  {evidenceFieldLabel(field.field)}
                </th>
                <td className="py-1 pr-3 break-words">
                  {field.publicationValue}
                </td>
                <td className="py-1 break-words">{field.variantValue}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {offer.differences.length > 0 ? (
        <p>
          <span className="text-muted-foreground">Sin confirmar: </span>
          {offer.differences.map((item) => item.label).join(', ')}
        </p>
      ) : null}
    </div>
  );
}
