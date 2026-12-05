import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ChosenOffer, NoOfferReason } from './offer-lines';
import { PlanTotals } from './plan-summary';
import { StrategyCard } from './strategy-card';
import { HistoryView } from './history-view';
import {
  comparisonItem,
  comparisonOffer,
  historyEntry,
  outcome,
  plan,
  planLine,
} from './fixtures';

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: unknown;
  }) => (
    <a href={href} {...rest}>
      {children as never}
    </a>
  ),
}));

describe('PlanTotals', () => {
  it('never sums shipping: every supplier says it is to be confirmed', () => {
    const p = plan();
    render(<PlanTotals totals={p} />);
    expect(screen.getByTestId('subtotals')).toHaveTextContent(
      'despacho por confirmar con el proveedor',
    );
    expect(screen.getByTestId('plan-totals')).toHaveTextContent('20.000 CLP');
  });

  it('shows the difference against the lowest cost and announces live totals', () => {
    render(
      <PlanTotals
        totals={plan()}
        live
        versus={{
          costDifference: '12400',
          suppliersFewer: 3,
          differentCostedItems: false,
        }}
      />,
    );
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByText(/\+12\.400 con 3 proveedores menos/)).toBeVisible();
  });

  it('warns that an incomplete total is incomplete', () => {
    render(
      <PlanTotals
        totals={plan({
          warnings: [
            { code: 'INCOMPLETE_TOTAL', missingItems: 1, unpricedItems: 0 },
          ],
        })}
      />,
    );
    expect(screen.getByText(/Total incompleto/)).toBeVisible();
  });
});

describe('StrategyCard', () => {
  it('labels a fewest-suppliers result as approximate', () => {
    render(
      <StrategyCard
        strategy="MIN_SUPPLIERS"
        outcome={outcome('MIN_SUPPLIERS', { approximate: true })}
      />,
    );
    expect(screen.getByTestId('approximate')).toHaveTextContent(
      'resultado aproximado',
    );
  });

  it('does not label an exact result as approximate', () => {
    render(<StrategyCard strategy="MIN_COST" outcome={outcome('MIN_COST')} />);
    expect(screen.queryByTestId('approximate')).not.toBeInTheDocument();
  });
});

describe('ChosenOffer and NoOfferReason', () => {
  it('shows the chosen offer with its cost', () => {
    render(<ChosenOffer line={planLine()} item={comparisonItem()} />);
    const chosen = screen.getByTestId('chosen-offer');
    expect(chosen).toHaveTextContent('Resina Ejemplo Flow A2 4 g');
    expect(chosen).toHaveTextContent('20.000');
  });

  it('flags a stale price', () => {
    render(
      <ChosenOffer
        line={planLine({ stale: true })}
        item={comparisonItem({ offers: [comparisonOffer({ stale: true })] })}
      />,
    );
    expect(screen.getByText(/desactualizado/i)).toBeVisible();
  });

  it('gives a reason when an item has no winner, including "elegir variante"', () => {
    render(
      <ChosenOffer
        line={planLine({
          publicationId: null,
          supplierId: null,
          supplierName: null,
          status: null,
          packs: null,
          cost: null,
          unassignedReason: 'CHOOSE_VARIANT',
        })}
        item={comparisonItem()}
      />,
    );
    expect(screen.getByText(/elegir variante/i)).toBeVisible();
  });

  it('says "sin búsqueda" for an item never searched, never "sin ofertas"', () => {
    render(<NoOfferReason reason="NOT_SEARCHED" />);
    expect(screen.getByText(/sin búsqueda/i)).toBeVisible();
    expect(screen.queryByText(/sin ofertas/i)).not.toBeInTheDocument();
  });
});

describe('HistoryView', () => {
  it('explains an empty history', () => {
    render(
      <HistoryView
        listId="list-1"
        entries={[]}
        deletingId={null}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByTestId('history-empty')).toBeVisible();
  });

  it('lists the runs in the order received, links to each and deletes only after confirming', async () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);
    render(
      <HistoryView
        listId="list-1"
        entries={[
          historyEntry({ id: 'run-2', versionNumber: 2 }),
          historyEntry({ id: 'run-1', versionNumber: 1 }),
        ]}
        deletingId={null}
        onDelete={onDelete}
      />,
    );
    const items = within(
      screen.getByRole('list', { name: 'Comparaciones de la lista' }),
    ).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('2');
    expect(
      within(items[0]!)
        .getAllByRole('link')
        .some((l) => l.getAttribute('href')?.includes('run-2')),
    ).toBe(true);
    await userEvent.click(
      within(items[0]!).getByRole('button', { name: /eliminar/i }),
    );
    expect(onDelete).not.toHaveBeenCalled();
  });
});
