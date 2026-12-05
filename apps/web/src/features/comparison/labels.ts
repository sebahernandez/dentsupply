import type {
  ApprovalLevel,
  ComparisonOffer,
  ComparisonStrategy,
  NoWinnerReason,
  PlanUnassignedReason,
  PlanWarning,
  RunWarning,
  StrategyOutcome,
  TaxStatus,
} from '@/lib/api/types';

// Copy of the comparison screens (HU-043..HU-050). The vocabulary is
// "solicitud de cotización": nothing here talks about buying or ordering.

export const STRATEGY_LABELS: Record<ComparisonStrategy, string> = {
  MIN_COST: 'Menor costo',
  MIN_SUPPLIERS: 'Menos proveedores',
};

export const STRATEGY_HELP: Record<ComparisonStrategy, string> = {
  MIN_COST:
    'Para cada ítem, la oferta elegible de menor costo total conocido para la cantidad pedida.',
  MIN_SUPPLIERS:
    'La combinación que cubre más ítems con la menor cantidad de proveedores; el costo solo desempata.',
};

export const APPROXIMATE_LABEL = 'resultado aproximado';
export const APPROXIMATE_HELP =
  'Hay muchos proveedores candidatos: se usó un método aproximado, no la combinación óptima exacta.';

export const SHIPPING_TO_CONFIRM = 'despacho por confirmar con el proveedor';
export const OTHER_CURRENCY_LABEL = 'otra moneda, no comparada';
export const NOT_SEARCHED_LABEL = 'sin búsqueda';
export const PRICE_ON_REQUEST_LABEL = 'precio por consultar';

/** Why an item has no offer in a strategy or in a selection. */
export const NO_WINNER_LABELS: Record<PlanUnassignedReason, string> = {
  NOT_SEARCHED: 'Sin búsqueda',
  CHOOSE_VARIANT: 'Elegir variante',
  NO_RESULTS: 'Sin resultados',
  ONLY_UNAPPROVED: 'Solo ofertas sin aprobar',
  PRICE_ON_REQUEST: 'Precio por consultar',
  UNIT_NOT_COMPARABLE: 'Unidad no comparable',
  OTHER_CURRENCY_ONLY: 'Solo en otra moneda, no comparada',
  LEFT_UNASSIGNED: 'Sin asignar',
};

export const NO_WINNER_HELP: Record<NoWinnerReason, string> = {
  NOT_SEARCHED:
    'La búsqueda de este ítem no se completó: no sabemos si hay ofertas. Actualiza los resultados de la versión y compara de nuevo.',
  CHOOSE_VARIANT:
    'Los resultados traen más de una variante del producto. Elige cuáles aceptas en la versión de la lista y compara de nuevo.',
  NO_RESULTS: 'La búsqueda se hizo y no encontró ofertas en el catálogo.',
  ONLY_UNAPPROVED:
    'Solo hay ofertas que necesitan tu aprobación para este ítem. Apruébalas en la versión de la lista y compara de nuevo.',
  PRICE_ON_REQUEST:
    'Las ofertas elegibles no informan un precio: el ítem queda fuera del total.',
  UNIT_NOT_COMPARABLE:
    'La unidad pedida no se puede convertir a envases de la oferta: no se calcula su costo.',
  OTHER_CURRENCY_ONLY:
    'Las ofertas están en otra moneda y no se comparan en esta versión.',
};

export const OFFER_STATUS_LABELS: Record<
  ComparisonOffer['status'],
  string | null
> = {
  COMPUTED: null,
  PRICE_ON_REQUEST: 'Precio por consultar',
  UNIT_NOT_COMPARABLE: 'Unidad no comparable',
  OTHER_CURRENCY: 'Otra moneda, no comparada',
};

export const TAX_LABELS: Record<TaxStatus, string> = {
  INCLUDED: 'IVA incluido',
  EXCLUDED: 'IVA no incluido',
  UNKNOWN: 'IVA desconocido',
};

export const STALE_PRICE_LABEL = 'Precio desactualizado';

export const APPROVAL_LEVEL_LABELS: Record<ApprovalLevel, string> = {
  POSSIBLE: 'Coincidencia posible',
  ALTERNATIVE: 'Alternativa',
  UNCLASSIFIED: 'Sin clasificar (se trata como posible)',
};

export const ALTERNATIVE_NOT_EQUIVALENT =
  'Esta oferta es una alternativa: no es equivalente al producto buscado y no se asume equivalencia clínica. Evalúala tú antes de usarla.';

export const APPROVED_UNAVAILABLE = 'aprobada, ya no disponible';

/** Exact decimal string -> "12.400" / "12.400,5" without going through floats. */
export function formatAmount(value: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) return value;
  const [, sign = '', integer = '', fraction = ''] = match;
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const decimals = fraction.replace(/0+$/, '');
  return `${sign}${grouped}${decimals ? `,${decimals}` : ''}`;
}

export function formatClp(value: string): string {
  return `${formatAmount(value)} CLP`;
}

function pluralize(word: string, count: string): string {
  if (count === '1') return word;
  if (['pack', 'display', 'blister'].includes(word)) return `${word}s`;
  return /[aeiouáéíóú]$/i.test(word) ? `${word}s` : `${word}es`;
}

/** "2 cajas": the whole packs an offer needs for the requested quantity. */
export function describePacks(packs: string, packType: string | null): string {
  const count = formatAmount(packs);
  return packType === null
    ? `${count} ${packs === '1' ? 'envase' : 'envases'}`
    : `${count} ${pluralize(packType, packs)}`;
}

export function describeLeftover(leftover: {
  amount: string;
  unit: string;
}): string {
  return `Sobrante: ${formatAmount(leftover.amount)} ${pluralize(leftover.unit, leftover.amount)}`;
}

/** "+12.400 con 3 proveedores menos" (HU-045 transparency). */
export function describeVersusMinCost(
  versus: NonNullable<StrategyOutcome['versusMinCost']>,
): string {
  const amount = versus.costDifference.startsWith('-')
    ? formatAmount(versus.costDifference)
    : `+${formatAmount(versus.costDifference)}`;
  const fewer = versus.suppliersFewer;
  const suppliers =
    fewer === 0
      ? 'la misma cantidad de proveedores'
      : fewer > 0
        ? `${fewer} ${fewer === 1 ? 'proveedor menos' : 'proveedores menos'}`
        : `${-fewer} ${fewer === -1 ? 'proveedor más' : 'proveedores más'}`;
  return `${amount} con ${suppliers}`;
}

export function describeCoverage(coverage: {
  covered: number;
  total: number;
}): string {
  return `${coverage.covered} de ${coverage.total} ${coverage.total === 1 ? 'ítem cubierto' : 'ítems cubiertos'}`;
}

export function describeSuppliers(count: number): string {
  return `${count} ${count === 1 ? 'proveedor' : 'proveedores'}`;
}

/** Warning of a total (strategy or selection), in plain words. */
export function describePlanWarning(warning: PlanWarning): string {
  switch (warning.code) {
    case 'INCOMPLETE_TOTAL': {
      const parts: string[] = [];
      if (warning.missingItems > 0) {
        parts.push(
          `${warning.missingItems} ${warning.missingItems === 1 ? 'ítem sin oferta asignada' : 'ítems sin oferta asignada'}`,
        );
      }
      if (warning.unpricedItems > 0) {
        parts.push(
          `${warning.unpricedItems} ${warning.unpricedItems === 1 ? 'ítem con precio por consultar' : 'ítems con precio por consultar'}`,
        );
      }
      return `Total incompleto: ${parts.join(' y ')}.`;
    }
    case 'STALE_PRICES':
      return `El total incluye ${warning.lines} ${warning.lines === 1 ? 'precio desactualizado' : 'precios desactualizados'} (más de 72 horas sin verificar).`;
    case 'MIXED_TAX':
      return 'El total mezcla precios con y sin IVA (o con IVA desconocido). No se aplicó ninguna tasa de impuesto.';
    case 'NOT_SEARCHED':
      return `${warning.items} ${warning.items === 1 ? 'ítem quedó sin búsqueda' : 'ítems quedaron sin búsqueda'}: no es lo mismo que «sin ofertas».`;
  }
}

/** Warning of a whole run, in plain words. */
export function describeRunWarning(warning: RunWarning): string {
  switch (warning.code) {
    case 'ITEMS_WITHOUT_SEARCH':
      return `${warning.items} ${warning.items === 1 ? 'ítem figura' : 'ítems figuran'} sin búsqueda (no «sin ofertas»): la búsqueda de la versión terminó incompleta. Actualiza los resultados y compara de nuevo para incluirlos.`;
    case 'STALE_PRICES':
      return `${warning.offers} ${warning.offers === 1 ? 'oferta participa con precio desactualizado' : 'ofertas participan con precio desactualizado'} (más de 72 horas sin verificar). Cada total que las incluye lo advierte.`;
    case 'VARIANT_CHOICE_REQUIRED':
      return `${warning.items} ${warning.items === 1 ? 'ítem necesita' : 'ítems necesitan'} que elijas variante: no participan en ninguna estrategia hasta entonces.`;
    case 'VARIANT_CHOICE_UNAVAILABLE':
      return `${warning.choices} ${warning.choices === 1 ? 'variante elegida ya no aparece' : 'variantes elegidas ya no aparecen'} entre los resultados y no tiene efecto.`;
  }
}

export const SELECTION_FIXED_QUANTITIES =
  'Las cantidades vienen de la versión de la lista y no se editan aquí. Para cambiarlas, crea una versión nueva de la lista.';

export const DRAFT_NEVER_SENT =
  'Esto es un borrador de solicitud de cotización. DentSupply no envía nada: tú lo abres en WhatsApp o en tu correo y lo envías desde allí.';

export const OPEN_NOTICE =
  'Revisa el mensaje y envíalo desde WhatsApp o tu correo. DentSupply no sabe si el mensaje se envió.';

export const REGENERATE_WARNING =
  'Volver a generar los borradores reemplaza su texto con uno nuevo, y se pierden las ediciones que hiciste. Esta acción no se puede deshacer.';

export const TOO_LONG_WARNING =
  'El texto es muy largo para un enlace: puede cortarse al abrirlo. Puedes copiar el texto y abrir el canal sin texto, para pegarlo allí.';
