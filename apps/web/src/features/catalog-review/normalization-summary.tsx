import type {
  BaseUnit,
  NormalizationView,
  PublicationReviewDetail,
} from '@/lib/api/types';
import { UNIT_LABELS, reasonLabel } from './labels';

type Normalization = PublicationReviewDetail['normalization'];

const UNKNOWN = 'Desconocido';

function content(view: NormalizationView): string {
  if (view.contentPerUnit === null || view.contentUnit === null) return UNKNOWN;
  return `${view.contentPerUnit} ${UNIT_LABELS[view.contentUnit as BaseUnit]}`;
}

const text = (value: string | number | null): string =>
  value === null ? UNKNOWN : String(value);

/**
 * Effective normalization next to the automatic one and the reviewer's
 * overrides. The effective column is what the platform uses; the original
 * content of the publication is never altered by any of them.
 */
export function NormalizationSummary({
  normalization,
}: {
  normalization: Normalization;
}) {
  const rows: { label: string; pick: (view: NormalizationView) => string }[] = [
    { label: 'Tipo de envase', pick: (v) => text(v.packType) },
    { label: 'Unidades por envase', pick: (v) => text(v.unitsPerPack) },
    { label: 'Tipo de unidad', pick: (v) => text(v.unitType) },
    { label: 'Contenido por unidad', pick: content },
  ];
  const overrideOf = (pick: (v: NormalizationView) => string) => {
    const value = pick(normalization.override);
    return value === UNKNOWN ? '—' : value;
  };
  return (
    <div className="grid gap-2 text-sm" data-testid="normalization">
      <table className="w-full text-left">
        <caption className="sr-only">
          Normalización efectiva, automática y corregida
        </caption>
        <thead>
          <tr className="border-b text-xs text-muted-foreground">
            <th scope="col" className="py-1 pr-3 font-medium">
              Dato
            </th>
            <th scope="col" className="py-1 pr-3 font-medium">
              Efectivo
            </th>
            <th scope="col" className="py-1 pr-3 font-medium">
              Automático
            </th>
            <th scope="col" className="py-1 font-medium">
              Corrección manual
            </th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b">
            <th scope="row" className="py-1 pr-3 text-left font-normal">
              Marca
            </th>
            <td className="py-1 pr-3 font-medium">
              {normalization.brand.effective ?? UNKNOWN}
            </td>
            <td className="py-1 pr-3">
              {normalization.brand.automatic ?? UNKNOWN}
            </td>
            <td className="py-1">{normalization.brand.override ?? '—'}</td>
          </tr>
          {rows.map(({ label, pick }) => (
            <tr key={label} className="border-b last:border-0">
              <th scope="row" className="py-1 pr-3 text-left font-normal">
                {label}
              </th>
              <td
                className="py-1 pr-3 font-medium"
                data-testid={`effective-${label}`}
              >
                {pick(normalization.effective)}
              </td>
              <td className="py-1 pr-3">{pick(normalization.automatic)}</td>
              <td className="py-1">{overrideOf(pick)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {normalization.resolvedReasons.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          Motivos marcados como resueltos por un revisor:{' '}
          {normalization.resolvedReasons.map(reasonLabel).join(', ')}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Versión del normalizador: {normalization.normalizerVersion}
      </p>
    </div>
  );
}
