import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type {
  AuditPage,
  CatalogItem,
  IntegrationDetail,
  SupplierAnalytics,
} from '@/lib/api/types';
import { AnalyticsView } from './analytics-views';
import { AuditTable } from './audit-views';
import { CatalogTable, SyncErrorsView } from './catalog-views';
import { IntegrationDetailView } from './integration-detail-views';
import { abilitiesOf } from './permissions';
import { PublicationsSummary } from './overview-views';

const integration = (
  over: Partial<IntegrationDetail> = {},
): IntegrationDetail => ({
  id: 'i1',
  platform: 'SHOPIFY',
  name: 'Tienda Shopify',
  shopDomain: 'tienda.myshopify.com',
  status: 'ACTIVE',
  health: 'DELAYED',
  grantedScopes: ['read_products', 'read_inventory'],
  lastSuccessfulSyncAt: '2026-12-01T10:00:00.000Z',
  lastAttemptAt: '2026-12-02T10:00:00.000Z',
  nextScheduledSyncAt: '2026-12-06T10:00:00.000Z',
  lastWebhookAt: '2026-12-03T10:00:00.000Z',
  credentialsSavedAt: '2026-11-01T10:00:00.000Z',
  ...over,
});

function detail(role: 'OWNER' | 'MANAGER' | 'VIEWER', over = {}) {
  return render(
    <IntegrationDetailView
      integration={integration(over)}
      abilities={abilitiesOf(role)}
      pending={null}
      onReconnect={vi.fn()}
      onSync={vi.fn()}
      onDisconnect={vi.fn()}
    />,
  );
}

describe('IntegrationDetailView (HU-052, HU-054)', () => {
  it('shows the health, scopes and dates, and no secret', () => {
    const { container } = detail('OWNER');
    expect(screen.getByTestId('health')).toHaveTextContent('Atrasada');
    const details = screen.getByTestId('integration-details');
    expect(
      within(details).getByText('read_products, read_inventory'),
    ).toBeInTheDocument();
    expect(
      within(details).getByText('Último webhook recibido'),
    ).toBeInTheDocument();
    expect(container.textContent).not.toMatch(
      /shpat_|ck_|cs_|token\b.*[a-z0-9]{12}/i,
    );
    expect(
      screen.getByText(/nunca mostramos claves ni tokens/),
    ).toBeInTheDocument();
  });
  it('lets OWNER and MANAGER sync and disconnect, and only reconnect a revoked one', () => {
    for (const role of ['OWNER', 'MANAGER'] as const) {
      const { unmount } = detail(role);
      expect(
        screen.getByRole('button', { name: 'Sincronizar ahora' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Desconectar Tienda Shopify' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Reconectar' }),
      ).not.toBeInTheDocument();
      unmount();
    }
    detail('MANAGER', { status: 'REVOKED', health: 'REQUIRES_RECONNECT' });
    expect(
      screen.getByRole('button', { name: 'Reconectar' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Sincronizar ahora' }),
    ).not.toBeInTheDocument();
  });
  it('gives a VIEWER no action at all', () => {
    detail('VIEWER');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByTestId('read-only')).toBeInTheDocument();
  });
  it('hides the webhook row for WooCommerce', () => {
    detail('OWNER', { platform: 'WOOCOMMERCE', lastWebhookAt: null });
    expect(
      screen.queryByText('Último webhook recibido'),
    ).not.toBeInTheDocument();
  });
  it('triggers sync from the button', async () => {
    const onSync = vi.fn();
    render(
      <IntegrationDetailView
        integration={integration()}
        abilities={abilitiesOf('OWNER')}
        pending={null}
        onReconnect={vi.fn()}
        onSync={onSync}
        onDisconnect={vi.fn()}
      />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Sincronizar ahora' }),
    );
    expect(onSync).toHaveBeenCalledOnce();
  });
});

describe('AnalyticsView (HU-055)', () => {
  const data: SupplierAnalytics = {
    weeks: ['2026-11-16', '2026-11-23'],
    openWeek: { weekStart: '2026-11-30', status: 'IN_PROGRESS' },
    total: [
      { weekStart: '2026-11-16', status: 'BELOW_THRESHOLD' },
      { weekStart: '2026-11-23', status: 'OK', appearances: 31 },
    ],
    publications: [
      {
        publicationId: 'p1',
        title: 'Guantes de nitrilo',
        code: 'GN-1',
        weeks: [
          { weekStart: '2026-11-16', status: 'INCOMPLETE' },
          { weekStart: '2026-11-23', status: 'OK', appearances: 9 },
        ],
      },
    ],
  };
  it('renders below-threshold, incomplete and in-progress weeks without numbers', () => {
    render(<AnalyticsView data={data} />);
    const weeks = screen.getAllByTestId('total-week');
    expect(weeks[0]).toHaveTextContent('menos de 5');
    expect(weeks[1]).toHaveTextContent('31');
    const row = screen.getByTestId('analytics-publication');
    expect(row).toHaveTextContent('datos incompletos');
    expect(row).toHaveTextContent('9');
    expect(row).toHaveTextContent('en curso');
    expect(screen.getByTestId('open-week')).toHaveTextContent('en curso');
    expect(screen.getByTestId('analytics-note')).toHaveTextContent(
      'anónimos y agregados',
    );
  });
  it('says so when there are no appearances yet', () => {
    render(<AnalyticsView data={{ ...data, publications: [] }} />);
    expect(screen.getByTestId('analytics-empty')).toBeInTheDocument();
  });
});

const item = (over: Partial<CatalogItem> = {}): CatalogItem => ({
  id: 'c1',
  title: 'Resina A2',
  code: 'RES-A2',
  brand: null,
  price: null,
  currency: null,
  taxStatus: 'UNKNOWN',
  stock: { state: 'UNKNOWN', quantity: null, reported: null },
  source: { id: 's1', name: 'Tienda' },
  lastVerifiedAt: null,
  state: 'CURRENT',
  classification: 'UNCLASSIFIED',
  notes: { price: null, stock: null, classification: null },
  ...over,
});

describe('CatalogTable (HU-053)', () => {
  it('uses the words for missing data and never invents values', () => {
    render(
      <CatalogTable
        data={{
          page: 1,
          pageSize: 50,
          total: 1,
          totalPages: 1,
          items: [item()],
        }}
        onPage={vi.fn()}
      />,
    );
    const row = screen.getByTestId('publication-row');
    expect(row).toHaveTextContent('Precio por consultar');
    expect(row).toHaveTextContent('Stock desconocido');
    expect(row).toHaveTextContent('sin clasificar');
    expect(row).toHaveTextContent('Vigente');
    expect(
      screen.getByRole('columnheader', { name: 'Última verificación' }),
    ).toBeInTheDocument();
  });
  it('is read only: no edit action and paginates', async () => {
    const onPage = vi.fn();
    render(
      <CatalogTable
        data={{
          page: 2,
          pageSize: 50,
          total: 120,
          totalPages: 3,
          items: [item()],
        }}
        onPage={onPage}
      />,
    );
    expect(
      screen.queryByRole('button', { name: /editar/i }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Siguiente' }));
    expect(onPage).toHaveBeenCalledWith(3);
    expect(screen.getByTestId('page-info')).toHaveTextContent('Página 2 de 3');
  });
  it('shows an empty state', () => {
    render(
      <CatalogTable
        data={{ page: 1, pageSize: 50, total: 0, totalPages: 1, items: [] }}
        onPage={vi.fn()}
      />,
    );
    expect(screen.getByTestId('catalog-empty')).toBeInTheDocument();
  });
});

describe('SyncErrorsView (HU-053)', () => {
  it('lists the failed items by reference and code, with the real total', () => {
    render(
      <SyncErrorsView
        data={{
          source: { id: 's1', name: 'Tienda', kind: 'SHOPIFY' },
          lastSync: {
            runId: 'r1',
            status: 'PARTIAL',
            startedAt: '2026-12-01T10:00:00.000Z',
            finishedAt: '2026-12-01T10:01:00.000Z',
            durationMs: 60000,
            errorCode: null,
            errorCodes: { INVALID_PRICE: 3 },
            errorCount: 3,
            stopReason: null,
          },
          items: [{ ref: 'gid://shopify/Product/1', code: 'INVALID_PRICE' }],
          itemsListed: 1,
        }}
      />,
    );
    expect(screen.getByTestId('error-count')).toHaveTextContent('3');
    expect(screen.getByTestId('error-item')).toHaveTextContent('INVALID_PRICE');
    expect(
      screen.getByText('Se listan 1 de 3 ítems con error.'),
    ).toBeInTheDocument();
  });
  it('says when nothing finished yet', () => {
    render(
      <SyncErrorsView
        data={{
          source: { id: 's1', name: 'Tienda', kind: 'SHOPIFY' },
          lastSync: null,
          items: [],
          itemsListed: 0,
        }}
      />,
    );
    expect(screen.getByTestId('sync-never')).toBeInTheDocument();
  });
});

describe('PublicationsSummary (HU-051)', () => {
  it('shows zero counts and offers the catalog and analytics, never a paid position', () => {
    render(
      <PublicationsSummary
        summary={{ current: 0, notCurrent: 0, inReview: 0, failedSources: [] }}
      />,
    );
    expect(screen.getByTestId('count-current')).toHaveTextContent('0');
    expect(
      screen.getByRole('link', { name: 'Ver catálogo propio' }),
    ).toHaveAttribute('href', '/supplier/catalog');
    expect(screen.getByRole('link', { name: 'Ver analítica' })).toHaveAttribute(
      'href',
      '/supplier/analytics',
    );
    expect(document.body.textContent).not.toMatch(
      /posici|ranking|patrocin|destacar|pagar/i,
    );
  });
  it('lists the sources whose last sync failed', () => {
    render(
      <PublicationsSummary
        summary={{
          current: 3,
          notCurrent: 1,
          inReview: 2,
          failedSources: [{ id: 's9', name: 'Tienda con error' }],
        }}
      />,
    );
    expect(
      within(screen.getByTestId('failed-sources')).getByRole('link', {
        name: 'Tienda con error',
      }),
    ).toBeInTheDocument();
  });
});

describe('AuditTable (HU-059)', () => {
  const page = (events: AuditPage['events']): AuditPage => ({
    page: 1,
    pageSize: 50,
    total: events.length,
    totalPages: 1,
    events,
  });
  it('shows staff as "Staff de DentSupply" with the action and target', () => {
    render(
      <AuditTable
        data={page([
          {
            id: 'e1',
            at: '2026-12-01T10:00:00.000Z',
            action: 'source.paused',
            result: 'success',
            target: { type: 'source', id: 'abc' },
            actor: { kind: 'STAFF', label: 'Staff de DentSupply' },
            metadata: { reason: 'permiso retirado' },
          },
        ])}
        onPage={vi.fn()}
      />,
    );
    const row = screen.getByTestId('audit-row');
    expect(row).toHaveTextContent('Staff de DentSupply');
    expect(row).toHaveTextContent('Fuente pausada');
    expect(row).toHaveTextContent('source · abc');
  });
  it('says so when no event matches the filters', () => {
    render(<AuditTable data={page([])} onPage={vi.fn()} />);
    expect(screen.getByTestId('audit-empty')).toBeInTheDocument();
  });
});
