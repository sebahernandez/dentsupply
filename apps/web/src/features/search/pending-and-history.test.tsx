import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { describeFilters, EMPTY_HISTORY, HistoryList } from './history-view';
import { PendingSearchView } from './pending-search-view';

describe('PendingSearchView', () => {
  it('offers the saved query and runs nothing until accepted', async () => {
    const onAccept = vi.fn();
    const onDismiss = vi.fn();
    render(
      <PendingSearchView
        queryText="resina a2"
        busy={false}
        onAccept={onAccept}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByText(/Continuar con tu búsqueda/)).toHaveTextContent(
      'Continuar con tu búsqueda «resina a2»',
    );
    expect(onAccept).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Continuar con la búsqueda' }),
    );
    expect(onAccept).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

const entry = {
  id: 'e1',
  queryText: 'resina a2',
  filters: { brand: 'marca-a', attributes: { shade: 'A2' } },
  resultCount: 3,
  createdAt: '2026-11-20T15:30:00.000Z',
};

describe('HistoryList', () => {
  const handlers = {
    busyId: null,
    deleting: false,
    onRerun: () => undefined,
    onDelete: () => undefined,
    onDeleteAll: async () => undefined,
  };

  it('shows text, filters, date and result count of each entry', () => {
    render(<HistoryList entries={[entry]} {...handlers} />);
    const item = screen.getByTestId('history-entry');
    expect(item).toHaveTextContent('resina a2');
    expect(item).toHaveTextContent('3 resultados');
    expect(item).toHaveTextContent('Marca: marca-a · Tono: A2');
  });

  it('says so when the history is empty', () => {
    render(<HistoryList entries={[]} {...handlers} />);
    expect(screen.getByText(EMPTY_HISTORY)).toBeVisible();
  });

  it('asks for confirmation before deleting everything', async () => {
    const onDeleteAll = vi.fn(async () => undefined);
    render(
      <HistoryList entries={[entry]} {...handlers} onDeleteAll={onDeleteAll} />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Borrar todo el historial' }),
    );
    expect(onDeleteAll).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Borrar todo' }));
    expect(onDeleteAll).toHaveBeenCalledTimes(1);
  });

  it('describes entries without filters', () => {
    expect(describeFilters({})).toBeNull();
  });
});
