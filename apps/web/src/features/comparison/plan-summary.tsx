import type { ReactNode } from 'react';
import type {
  ComparisonPlan,
  StrategyOutcome,
  SupplierSubtotal,
} from '@/lib/api/types';
import {
  SHIPPING_TO_CONFIRM,
  describeCoverage,
  describePlanWarning,
  describeSuppliers,
  describeVersusMinCost,
  formatClp,
} from './labels';

type Totals = Pick<
  ComparisonPlan,
  'coverage' | 'supplierCount' | 'knownTotal' | 'warnings'
> & { suppliers: SupplierSubtotal[] };

/**
 * Coverage, number of suppliers, known total and the subtotal of each
 * supplier (HU-044, HU-045, HU-047). Shipping is never summed: every supplier
 * says "despacho por confirmar con el proveedor". With `live` the totals are
 * announced when a change recalculates them.
 */
export function PlanTotals({
  totals,
  versus,
  live,
}: {
  totals: Totals;
  versus?: StrategyOutcome['versusMinCost'];
  live?: boolean;
}) {
  return (
    <div className="grid gap-3">
      <div
        className="grid gap-3"
        {...(live
          ? { role: 'status', 'aria-live': 'polite', 'aria-atomic': true }
          : {})}
        data-testid="plan-totals"
      >
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          <Fact label="Proveedores">
            <span data-testid="supplier-count">
              {describeSuppliers(totals.supplierCount)}
            </span>
          </Fact>
          <Fact label="Cobertura">
            <span data-testid="coverage">
              {describeCoverage(totals.coverage)}
            </span>
          </Fact>
          <Fact label="Total conocido">
            <span className="font-medium" data-testid="known-total">
              {formatClp(totals.knownTotal)}
            </span>
          </Fact>
          {versus ? (
            <Fact label="Diferencia frente a menor costo (CLP)">
              <span data-testid="versus-min-cost">
                {describeVersusMinCost(versus)}
              </span>
            </Fact>
          ) : null}
        </dl>
        {versus?.differentCostedItems ? (
          <p
            className="text-xs text-muted-foreground"
            data-testid="versus-note"
          >
            Los dos totales no suman los mismos ítems: la diferencia no es
            directamente comparable.
          </p>
        ) : null}
        {totals.warnings.length > 0 ? (
          <ul
            className="grid gap-1.5 rounded-md border border-amber-500/60 bg-amber-500/10 p-2 text-sm"
            aria-label="Avisos del total"
            data-testid="plan-warnings"
          >
            {totals.warnings.map((warning) => (
              <li key={warning.code} data-warning={warning.code}>
                {describePlanWarning(warning)}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {totals.suppliers.length > 0 ? (
        <SupplierSubtotals suppliers={totals.suppliers} />
      ) : null}
    </div>
  );
}

function SupplierSubtotals({ suppliers }: { suppliers: SupplierSubtotal[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm" data-testid="subtotals">
        <caption className="sr-only">Subtotal por proveedor</caption>
        <thead>
          <tr className="border-b text-xs text-muted-foreground">
            <th scope="col" className="py-1 pr-3 font-medium">
              Proveedor
            </th>
            <th scope="col" className="py-1 pr-3 font-medium">
              Ítems
            </th>
            <th scope="col" className="py-1 pr-3 font-medium">
              Subtotal conocido
            </th>
            <th scope="col" className="py-1 font-medium">
              Despacho
            </th>
          </tr>
        </thead>
        <tbody>
          {suppliers.map((supplier) => (
            <tr
              key={supplier.supplierId}
              className="border-b align-top last:border-0"
              data-testid="supplier-row"
            >
              <th scope="row" className="py-1.5 pr-3 font-medium break-words">
                {supplier.supplierName}
              </th>
              <td className="py-1.5 pr-3">
                {supplier.itemCount}
                {supplier.unpricedItems > 0
                  ? ` (${supplier.unpricedItems} con precio por consultar)`
                  : ''}
              </td>
              <td className="py-1.5 pr-3" data-testid="subtotal">
                {formatClp(supplier.subtotal)}
              </td>
              <td className="py-1.5 text-muted-foreground">
                {SHIPPING_TO_CONFIRM}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}
