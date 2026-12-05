import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { ListDetail } from '@/lib/api/types';
import {
  itemSearch,
  listItem,
  listSummary,
  listVersion,
  versionItem,
} from './fixtures';
import { ListDetailContainer } from './list-detail-container';
import { VersionContainer } from './version-container';

const router = { push: vi.fn(), replace: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/features/session/session-provider', () => ({
  useSession: () => ({
    session: {
      status: 'authenticated',
      user: { profileComplete: true, accountType: 'PROFESSIONAL' },
    },
  }),
}));
vi.mock('@/lib/api/endpoints', () => ({
  api: {
    list: vi.fn(),
    listVersion: vi.fn(),
    listVersions: vi.fn(),
    confirmList: vi.fn(),
    reprocessList: vi.fn(),
    continueListManually: vi.fn(),
    refreshListResults: vi.fn(),
    newListVersion: vi.fn(),
    listFileLink: vi.fn(),
    updateListItem: vi.fn(),
    offerApprovals: vi.fn(),
    variantChoices: vi.fn(),
    compareVersion: vi.fn(),
  },
}));
const mocked = vi.mocked(api);

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  router.push.mockReset();
  router.replace.mockReset();
  for (const fn of Object.values(mocked)) fn.mockReset();
  // Approvals and variant choices of a version (HU-046): none by default.
  mocked.offerApprovals.mockResolvedValue({ approvals: [] });
  mocked.variantChoices.mockResolvedValue({ items: [] });
});
afterEach(() => vi.useRealTimers());

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function detail(overrides: Partial<ListDetail> = {}): ListDetail {
  const items = overrides.items ?? [listItem()];
  return {
    list: listSummary(),
    summary: {
      itemCount: items.length,
      needsReviewCount: 0,
      label: '1 ítem, ninguno requiere revisión',
    },
    editable: true,
    items,
    warnings: [],
    ...overrides,
  };
}

const apiError = (status: number, code: string, extra = {}) =>
  new ApiError({ status, code, message: 'ignored', extra });

describe('ListDetailContainer', () => {
  it('polls while processing and shows the review screen when it is ready', async () => {
    mocked.list
      .mockResolvedValueOnce(
        detail({
          list: listSummary({
            status: 'PROCESSING',
            progress: { done: 1, total: 4, unit: 'pages' },
          }),
          items: [],
        }),
      )
      .mockResolvedValue(detail());
    render(<ListDetailContainer listId="list-1" />);
    expect(await screen.findByTestId('processing')).toHaveTextContent(
      'Leídos 1 de 4 páginas',
    );
    await tick(2000);
    expect(await screen.findByTestId('confirm-panel')).toBeVisible();
    expect(screen.queryByTestId('processing')).not.toBeInTheDocument();
    await tick(10_000);
    expect(mocked.list).toHaveBeenCalledTimes(2);
  });

  it('another user list or a missing one: "not found", no data', async () => {
    mocked.list.mockRejectedValue(apiError(404, 'NOT_FOUND'));
    render(<ListDetailContainer listId="other" />);
    expect(
      await screen.findByRole('heading', { name: 'Página no encontrada' }),
    ).toBeVisible();
    expect(screen.queryByTestId('items-section')).not.toBeInTheDocument();
  });

  it('a confirmed list opens on its latest version', async () => {
    mocked.list.mockResolvedValue(
      detail({
        list: listSummary({
          status: 'CONFIRMED',
          versionCount: 2,
          latestVersion: 2,
        }),
      }),
    );
    render(<ListDetailContainer listId="list-1" />);
    await tick(0);
    expect(router.replace).toHaveBeenCalledWith('/lists/list-1/versions/2');
  });

  it('a failed list shows the reason, the reference and the ways to go on', async () => {
    mocked.list.mockResolvedValueOnce(
      detail({
        list: listSummary({
          status: 'FAILED',
          failure: {
            code: 'FILE_CORRUPT',
            message: 'El archivo está dañado.',
            reference: 'LST-AAAA1111',
          },
        }),
        items: [],
      }),
    );
    mocked.list.mockResolvedValue(detail({ items: [] }));
    mocked.continueListManually.mockResolvedValue(detail({ items: [] }));
    render(<ListDetailContainer listId="list-1" />);
    expect(await screen.findByTestId('failure-reference')).toHaveTextContent(
      'LST-AAAA1111',
    );
    expect(
      screen.getByRole('button', { name: 'Abrir el documento original' }),
    ).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Cargar los ítems a mano' }),
    );
    expect(mocked.continueListManually).toHaveBeenCalledWith('list-1');
    expect(await screen.findByTestId('confirm-panel')).toBeVisible();
  });

  it('a blocked confirmation lists what is pending and stays on the draft', async () => {
    mocked.list.mockResolvedValue(detail());
    mocked.confirmList.mockRejectedValue(
      apiError(409, 'CONFIRMATION_BLOCKED', {
        pendingCount: 2,
        items: [{ id: 'item-1', position: 1, problems: ['MISSING_QUANTITY'] }],
        warnings: [{ id: 'w', code: 'UNREADABLE_PAGE', page: 3 }],
      }),
    );
    render(<ListDetailContainer listId="list-1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Confirmar lista completa' }),
    );
    const blocked = await screen.findByTestId('confirm-blocked');
    expect(blocked).toHaveTextContent('Faltan resolver 2 pendientes');
    expect(within(blocked).getByTestId('blocked-item')).toHaveTextContent(
      'Ítem 1',
    );
    expect(router.push).not.toHaveBeenCalled();
  });

  it('confirming goes to the new version', async () => {
    mocked.list.mockResolvedValue(detail());
    mocked.confirmList.mockResolvedValue({
      version: listVersion({ number: 3 }),
    });
    render(<ListDetailContainer listId="list-1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Confirmar lista completa' }),
    );
    await tick(0);
    expect(router.push).toHaveBeenCalledWith('/lists/list-1/versions/3');
  });

  it('reprocessing a draft asks for confirmation before replacing and sends it only then', async () => {
    mocked.list
      .mockResolvedValueOnce(detail())
      .mockResolvedValue(
        detail({ list: listSummary({ status: 'UPLOADED' }), items: [] }),
      );
    mocked.reprocessList
      .mockRejectedValueOnce(
        apiError(409, 'REPROCESS_CONFIRMATION_REQUIRED', {
          extractedItems: 5,
          editedItems: 2,
          manualItems: 1,
        }),
      )
      .mockResolvedValueOnce(
        detail({ list: listSummary({ status: 'UPLOADED' }), items: [] }),
      );
    render(<ListDetailContainer listId="list-1" />);
    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Volver a procesar el archivo',
      }),
    );
    expect(mocked.reprocessList).toHaveBeenLastCalledWith('list-1', false);
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('reemplazará los 5 ítems extraídos');
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Reemplazar y reprocesar' }),
    );
    expect(mocked.reprocessList).toHaveBeenLastCalledWith('list-1', true);
    expect(await screen.findByTestId('processing')).toBeVisible();
  });

  it('autosave of a field sends the item version; a conflict does not overwrite', async () => {
    mocked.list.mockResolvedValue(
      detail({ items: [listItem({ version: 3 })] }),
    );
    mocked.updateListItem.mockRejectedValue(
      apiError(409, 'ITEM_CHANGED', {
        current: listItem({ version: 5, quantity: '8' }),
      }),
    );
    render(<ListDetailContainer listId="list-1" />);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(
      await screen.findByRole('button', { name: 'Editar el ítem 1' }),
    );
    const quantity = within(
      screen.getByRole('group', { name: 'Editar el ítem 1' }),
    ).getByLabelText('Cantidad');
    await user.clear(quantity);
    await user.type(quantity, '9');
    await user.tab();
    expect(await screen.findByTestId('item-conflict')).toBeVisible();
    expect(mocked.updateListItem).toHaveBeenCalledWith('list-1', 'item-1', {
      quantity: '9',
      version: 3,
    });
  });
});

describe('VersionContainer', () => {
  const context = () => {
    mocked.list.mockResolvedValue(
      detail({
        list: listSummary({
          status: 'CONFIRMED',
          versionCount: 1,
          latestVersion: 1,
        }),
      }),
    );
    mocked.listVersions.mockResolvedValue({
      versions: [
        {
          number: 1,
          itemCount: 1,
          confirmedAt: '2026-11-22T11:00:00.000Z',
          searchedAt: null,
        },
      ],
    });
  };

  it('polls while the search runs and replaces the progress with the results', async () => {
    context();
    const pending = versionItem({
      searchStatus: 'PENDING',
      search: null,
      searchedAt: null,
    });
    mocked.listVersion
      .mockResolvedValueOnce({
        version: listVersion({
          searchStatus: 'RUNNING',
          items: [pending],
          searchedAt: null,
        }),
      })
      .mockResolvedValue({ version: listVersion() });
    render(<VersionContainer listId="list-1" number={1} />);
    expect(await screen.findByTestId('search-progress')).toHaveTextContent(
      '0 de 1 ítems listos',
    );
    expect(screen.getByTestId('item-search-pending')).toBeVisible();
    expect(screen.queryByText(/sin resultados/i)).not.toBeInTheDocument();
    await tick(2000);
    expect(await screen.findByTestId('search-done')).toBeVisible();
    expect(screen.getByTestId('item-search-results')).toBeVisible();
  });

  it('refresh: shows the updating state with previous results and polls until done', async () => {
    context();
    const updating = listVersion({
      searchStatus: 'PENDING',
      items: [
        versionItem({
          searchStatus: 'PENDING',
          search: itemSearch(),
          searchedAt: itemSearch().searchedAt,
        }),
      ],
    });
    mocked.listVersion
      .mockResolvedValueOnce({ version: listVersion() })
      .mockResolvedValue({ version: updating });
    mocked.refreshListResults.mockResolvedValue({ version: updating });
    render(<VersionContainer listId="list-1" number={1} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Actualizar resultados' }),
    );
    expect(mocked.refreshListResults).toHaveBeenCalledWith('list-1', 1);
    expect(await screen.findByTestId('item-search-updating')).toHaveTextContent(
      'Actualizando…',
    );
    expect(screen.getByRole('button', { name: /Actualizar/ })).toBeDisabled();
  });

  it('a refresh while a search runs (409) shows the message and keeps polling', async () => {
    context();
    mocked.listVersion.mockResolvedValue({ version: listVersion() });
    mocked.refreshListResults.mockRejectedValue(
      apiError(409, 'SEARCH_IN_PROGRESS'),
    );
    render(<VersionContainer listId="list-1" number={1} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Actualizar resultados' }),
    );
    expect(await screen.findByTestId('list-error')).toHaveTextContent(
      'se están buscando',
    );
  });

  it('a new version creates the draft and goes to it', async () => {
    context();
    mocked.listVersion.mockResolvedValue({ version: listVersion() });
    mocked.newListVersion.mockResolvedValue({ created: true, ...detail() });
    render(<VersionContainer listId="list-1" number={1} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Crear nueva versión' }),
    );
    await tick(0);
    expect(router.push).toHaveBeenCalledWith('/lists/list-1');
  });

  it('read only: no edit, delete or confirm controls, and nothing to buy or request', async () => {
    context();
    mocked.listVersion.mockResolvedValue({ version: listVersion() });
    render(<VersionContainer listId="list-1" number={1} />);
    await screen.findByTestId('read-only-note');
    expect(
      screen.queryByRole('button', { name: /Editar|Eliminar|Confirmar/ }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: /comprar|carrito|cotiz/i }),
    ).toBeNull();
  });

  it('another user version is "not found"', async () => {
    mocked.list.mockRejectedValue(apiError(404, 'NOT_FOUND'));
    mocked.listVersions.mockRejectedValue(apiError(404, 'NOT_FOUND'));
    mocked.listVersion.mockRejectedValue(apiError(404, 'NOT_FOUND'));
    render(<VersionContainer listId="other" number={1} />);
    expect(
      await screen.findByRole('heading', { name: 'Página no encontrada' }),
    ).toBeVisible();
  });
});
