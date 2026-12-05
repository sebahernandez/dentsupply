import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/badge';
import type { ComparisonStrategy, StrategyOutcome } from '@/lib/api/types';
import { PlanTotals } from './plan-summary';
import {
  APPROXIMATE_HELP,
  APPROXIMATE_LABEL,
  STRATEGY_HELP,
  STRATEGY_LABELS,
} from './labels';

/** One of the two strategies of a run, with the same facts side by side. */
export function StrategyCard({
  strategy,
  outcome,
  action,
}: {
  strategy: ComparisonStrategy;
  outcome: StrategyOutcome;
  action?: ReactNode;
}) {
  const headingId = `strategy-${strategy}-heading`;
  return (
    <section
      className="grid content-start gap-3 rounded-xl border p-4"
      aria-labelledby={headingId}
      data-testid={`strategy-${strategy}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="font-heading text-lg">
          {STRATEGY_LABELS[strategy]}
        </h2>
        {outcome.approximate ? (
          <Badge variant="outline" data-testid="approximate">
            {APPROXIMATE_LABEL}
          </Badge>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">{STRATEGY_HELP[strategy]}</p>
      {outcome.approximate ? (
        <p className="text-xs text-muted-foreground">{APPROXIMATE_HELP}</p>
      ) : null}
      <PlanTotals totals={outcome.plan} versus={outcome.versusMinCost} />
      {action}
    </section>
  );
}
