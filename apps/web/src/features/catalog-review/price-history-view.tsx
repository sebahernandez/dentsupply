import type { PriceHistoryEntry } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import {
  describeDeclaredStock,
  describePrice,
  describeStockQuantity,
  describeTax,
} from './labels';

/** Previous offer values, newest first. Staff only: never a professional view. */
export function PriceHistory({ entries }: { entries: PriceHistoryEntry[] }) {
  if (entries.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Aún no hay valores anteriores de esta oferta.
      </p>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm" data-testid="price-history">
        <caption className="sr-only">Historial de precios</caption>
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="py-1 pr-4 font-normal">
              Precio
            </th>
            <th scope="col" className="py-1 pr-4 font-normal">
              Impuestos
            </th>
            <th scope="col" className="py-1 pr-4 font-normal">
              Stock declarado
            </th>
            <th scope="col" className="py-1 font-normal">
              Vigencia
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr
              key={`${entry.validFrom}-${entry.validTo}`}
              className="border-t align-top"
              data-testid="price-history-entry"
            >
              <td className="py-1.5 pr-4">{describePrice(entry)}</td>
              <td className="py-1.5 pr-4">{describeTax(entry)}</td>
              <td className="py-1.5 pr-4">
                {describeDeclaredStock(entry.stockState)}
                {entry.stockReported
                  ? ` (${describeStockQuantity(entry.stockReported)})`
                  : ''}
              </td>
              <td className="py-1.5">
                Desde {formatDateTime(entry.validFrom)} hasta{' '}
                {formatDateTime(entry.validTo)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
