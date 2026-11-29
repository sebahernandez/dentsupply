import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { formatDateTime } from '@/lib/format';
import { itemSearch, listVersion, versionItem } from './fixtures';
import { SearchStatusBanner, VersionItems } from './version-view';

const banner = (
  version = listVersion(),
  props: Partial<Parameters<typeof SearchStatusBanner>[0]> = {},
) =>
  render(
    <SearchStatusBanner
      version={version}
      refreshFailed={false}
      refreshing={false}
      error={null}
      onRefresh={() => undefined}
      {...props}
    />,
  );

describe('SearchStatusBanner', () => {
  it('announces the progress politely while the search runs', () => {
    const items = [
      versionItem({ position: 1 }),
      versionItem({ position: 2, searchStatus: 'PENDING', search: null }),
    ];
    banner(listVersion({ searchStatus: 'RUNNING', items }));
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(within(status).getByTestId('search-progress')).toHaveTextContent(
      'Buscando ofertas: 1 de 2 ítems listos',
    );
    expect(screen.getByRole('button', { name: /Actualizar/ })).toBeDisabled();
  });

  it('says it is updating while a refresh keeps the previous results', () => {
    const items = [
      versionItem({ searchStatus: 'PENDING', search: itemSearch() }),
    ];
    banner(listVersion({ searchStatus: 'PENDING', items }));
    expect(screen.getByTestId('search-progress')).toHaveTextContent(
      'Actualizando los resultados',
    );
    expect(
      screen.getByText(/resultados anteriores, con la fecha/),
    ).toBeVisible();
  });

  it('DONE: shows the date and offers a refresh', async () => {
    const onRefresh = vi.fn();
    banner(listVersion(), { onRefresh });
    expect(screen.getByTestId('search-done')).toHaveTextContent(
      formatDateTime('2026-11-22T12:00:00.000Z'),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Actualizar resultados' }),
    );
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('PARTIAL: counts what is missing and offers to retry only those', () => {
    const items = [
      versionItem({ position: 1 }),
      versionItem({ position: 2, searchStatus: 'FAILED', search: null }),
    ];
    banner(listVersion({ searchStatus: 'PARTIAL', items }));
    expect(screen.getByTestId('search-partial')).toHaveTextContent(
      'Pudimos buscar 1 de 2 ítems. 1 no se pudieron buscar',
    );
    expect(
      screen.getByRole('button', { name: 'Reintentar los que faltan' }),
    ).toBeEnabled();
  });

  it('FAILED: reference code and no technical detail', () => {
    banner(
      listVersion({
        searchStatus: 'FAILED',
        searchFailureReference: 'LST-7K2M9QXD',
        items: [versionItem({ searchStatus: 'FAILED', search: null })],
      }),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'No pudimos buscar las ofertas de esta versión',
    );
    expect(screen.getByTestId('search-failure-reference')).toHaveTextContent(
      'LST-7K2M9QXD',
    );
  });

  it('shows the error of a refused refresh', () => {
    banner(listVersion(), {
      error: { message: 'Los resultados se están buscando.', reference: null },
    });
    expect(screen.getByTestId('list-error')).toHaveTextContent(
      'Los resultados se están buscando.',
    );
  });
});

describe('VersionItems', () => {
  const noResults = /sin resultados/i;

  it('"Sin resultados" only for an item whose search is DONE with NO_RESULTS', () => {
    render(
      <VersionItems
        canReport={false}
        items={[
          versionItem({
            position: 1,
            description: 'Item hecho sin resultados',
            search: itemSearch({ outcome: 'NO_RESULTS', total: 0 }),
          }),
          versionItem({
            position: 2,
            description: 'Item pendiente',
            searchStatus: 'PENDING',
            search: null,
            searchedAt: null,
          }),
          versionItem({
            position: 3,
            description: 'Item fallido',
            searchStatus: 'FAILED',
            search: itemSearch({ outcome: 'NO_RESULTS', total: 0 }),
          }),
          versionItem({
            position: 4,
            description: 'Item actualizando',
            searchStatus: 'PENDING',
            search: itemSearch({ outcome: 'NO_RESULTS', total: 0 }),
          }),
        ]}
      />,
    );
    const rows = screen.getAllByTestId('version-item');
    expect(
      within(rows[0]).getByTestId('item-search-no-results'),
    ).toHaveTextContent(noResults);
    for (const row of rows.slice(1)) {
      expect(row).not.toHaveTextContent(noResults);
    }
    expect(within(rows[1]).getByTestId('item-search-pending')).toBeVisible();
    expect(within(rows[2]).getByTestId('item-search-failed')).toBeVisible();
    expect(within(rows[3]).getByTestId('item-search-updating')).toBeVisible();
  });

  it('an updating item keeps its previous results with the date of that search', async () => {
    const search = itemSearch();
    render(
      <VersionItems
        canReport={false}
        items={[versionItem({ searchStatus: 'PENDING', search })]}
      />,
    );
    const block = screen.getByTestId('item-search-updating');
    expect(block).toHaveTextContent('Actualizando…');
    expect(block).toHaveTextContent(formatDateTime(search.searchedAt));
    await userEvent.click(
      within(block).getByRole('button', { name: /Resultados anteriores/ }),
    );
    // The same result components as the search screen (HU-004).
    expect(screen.getByTestId('variant')).toHaveTextContent(
      'Resina Ejemplo Flow',
    );
    expect(screen.getByTestId('offer')).toHaveTextContent(
      'Coincidencia exacta',
    );
  });

  it('reuses the offer card: level, contact channels and no invented data', async () => {
    render(<VersionItems canReport={false} items={[versionItem()]} />);
    await userEvent.click(
      screen.getByRole('button', { name: /Ver resultados/ }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Ver detalle y contacto' }),
    );
    expect(screen.getByTestId('offer-detail')).toHaveTextContent('WhatsApp');
    expect(
      screen.queryByRole('button', { name: /carrito|comprar/i }),
    ).toBeNull();
  });

  it('missing quantity is shown as missing, never as 1', () => {
    render(
      <VersionItems
        canReport={false}
        items={[versionItem({ quantity: null, unit: null })]}
      />,
    );
    expect(screen.getByText('Sin cantidad')).toBeVisible();
    expect(screen.getByText('Sin unidad')).toBeVisible();
  });
});
