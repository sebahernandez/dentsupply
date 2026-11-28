import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { SearchOffer } from '@/lib/api/types';
import { offer } from './fixtures';
import { OfferCard } from './offer-card';

// The report dialog talks to the API: these tests only need to know whether
// the button is offered.
vi.mock('@/features/catalog-report/report-match-button', () => ({
  ReportMatchButton: () => <button type="button">Reportar coincidencia</button>,
}));

function renderOffer(
  overrides: Parameters<typeof offer>[0] = {},
  canReport = false,
) {
  return render(
    <ul>
      <OfferCard offer={offer(overrides)} canReport={canReport} />
    </ul>,
  );
}

describe('OfferCard price, stock and shipping', () => {
  it('shows what the source declared', () => {
    renderOffer({
      shipping: 'Despacho en 48 horas',
      pricePerUnit: '850',
      pack: {
        packType: 'caja',
        unitsPerPack: 10,
        unitType: 'unidad',
        contentPerUnit: null,
      },
    });
    expect(screen.getByText(/8500 CLP/)).toBeVisible();
    expect(screen.getByText(/IVA incluido/)).toBeVisible();
    expect(screen.getByText('Precio por unidad')).toBeVisible();
    expect(screen.getByText('850 CLP')).toBeVisible();
    expect(screen.getByText('caja · 10 unidades')).toBeVisible();
    expect(
      screen.getByText('Disponible · Confirmado por la tienda del proveedor'),
    ).toBeVisible();
    expect(screen.getByText('Despacho en 48 horas')).toBeVisible();
  });

  it('never invents a price, a stock or a shipping cost', () => {
    renderOffer({
      price: null,
      taxStatus: 'UNKNOWN',
      stock: { state: 'UNKNOWN', availability: null },
      shipping: null,
      pricePerUnit: null,
    });
    expect(screen.getByText('Precio por consultar')).toBeVisible();
    expect(screen.getByText('Stock desconocido')).toBeVisible();
    expect(
      screen.getByText('Despacho por confirmar con el proveedor'),
    ).toBeVisible();
    expect(screen.queryByText('Precio por unidad')).not.toBeInTheDocument();
    expect(screen.queryByText(/IVA/)).not.toBeInTheDocument();
  });

  it('shows the source and the last verification date', () => {
    renderOffer();
    expect(
      screen.getByText('Proveedor Ejemplo · Archivo Ejemplo'),
    ).toBeVisible();
    expect(screen.getByText('Última verificación')).toBeVisible();
    expect(screen.queryByTestId('stale-badge')).not.toBeInTheDocument();
  });

  it('says so when there is no verification date', () => {
    renderOffer({ verifiedAt: null });
    expect(screen.getByText('Sin fecha de verificación')).toBeVisible();
  });

  it('marks a stale offer as outdated, keeping its last verification', () => {
    renderOffer({ stale: true });
    expect(screen.getByTestId('stale-badge')).toHaveTextContent(
      'Desactualizado',
    );
    expect(screen.getByTestId('stale-note')).toHaveTextContent(
      /última actualización de esta fuente falló/,
    );
    expect(screen.getByTestId('stale-note')).toHaveTextContent(
      /Última verificación: /,
    );
    expect(screen.getByTestId('offer')).toHaveAttribute('data-stale', 'true');
    expect(screen.queryByTestId('verified-ago')).not.toBeInTheDocument();
  });

  it('shows how long ago the price was verified when it is not stale', () => {
    render(
      <ul>
        <OfferCard
          offer={offer({ verifiedAt: '2026-11-20T12:30:00.000Z' })}
          canReport={false}
          now={new Date('2026-11-20T15:30:00.000Z')}
        />
      </ul>,
    );
    expect(screen.getByTestId('verified-ago')).toHaveTextContent(
      'Verificado hace 3 horas',
    );
    expect(screen.queryByTestId('stale-badge')).not.toBeInTheDocument();
  });

  it('keeps "Precio por consultar" without a verification claim', () => {
    renderOffer({ price: null });
    expect(screen.getByText('Precio por consultar')).toBeVisible();
    expect(screen.queryByTestId('verified-ago')).not.toBeInTheDocument();
  });
});

describe('OfferCard stock states', () => {
  const cases: [string, SearchOffer['stock'], string][] = [
    [
      'confirmado y disponible',
      { state: 'CONFIRMED', availability: 'AVAILABLE' },
      'Disponible · Confirmado por la tienda del proveedor',
    ],
    [
      'confirmado y sin stock',
      { state: 'CONFIRMED', availability: 'OUT_OF_STOCK' },
      'Sin stock · Confirmado por la tienda del proveedor',
    ],
    [
      'confirmado y bajo pedido',
      { state: 'CONFIRMED', availability: 'BACKORDER' },
      'Bajo pedido · Confirmado por la tienda del proveedor',
    ],
    [
      'informado y disponible',
      { state: 'REPORTED', availability: 'AVAILABLE' },
      'Disponible según el proveedor',
    ],
    [
      'informado y sin stock',
      { state: 'REPORTED', availability: 'OUT_OF_STOCK' },
      'Sin stock según el proveedor',
    ],
    [
      'informado y bajo pedido',
      { state: 'REPORTED', availability: 'BACKORDER' },
      'Bajo pedido según el proveedor',
    ],
    [
      'desconocido',
      { state: 'UNKNOWN', availability: null },
      'Stock desconocido',
    ],
  ];

  it.each(cases)('muestra el stock %s', (_name, stock, text) => {
    renderOffer({ stock });
    expect(screen.getByText(text)).toBeVisible();
  });

  it('un stock desactualizado nunca se lee como disponible y trae la fecha', () => {
    renderOffer({
      stale: true,
      stock: { state: 'STALE', availability: 'AVAILABLE' },
    });
    const text = screen.getByText(/Stock desactualizado/).textContent ?? '';
    expect(text).toMatch(/Última verificación: /);
    expect(text).not.toMatch(/Disponible/);
  });

  it('nunca muestra una cantidad exacta de stock', () => {
    // The backend would have had quantity 12 for this offer.
    const { container } = renderOffer({
      stock: { state: 'CONFIRMED', availability: 'AVAILABLE' },
    });
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/Cantidad/);
    expect(text).not.toMatch(/\(12\)/);
  });
});

describe('OfferCard detail and differences', () => {
  it('highlights what a POSSIBLE offer could not confirm', () => {
    renderOffer({
      level: 'POSSIBLE',
      preselectable: false,
      differences: [{ key: 'shade', label: 'Tono' }],
    });
    const box = screen.getByTestId('differences');
    expect(within(box).getByText('No se pudo confirmar:')).toBeVisible();
    expect(within(box).getByText('Tono')).toBeVisible();
  });

  it('keeps the evidence and the contact behind the detail button', async () => {
    renderOffer();
    expect(screen.queryByTestId('evidence')).not.toBeInTheDocument();
    const button = screen.getByRole('button', {
      name: 'Ver detalle y contacto',
    });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('evidence')).toHaveTextContent(
      'Marca, línea y todos los atributos coinciden',
    );
    expect(screen.getByTestId('evidence')).toHaveTextContent('Tono');
    expect(screen.getByTestId('contact')).toBeVisible();
  });

  it('offers the report button only for a classified match of a signed-in user', () => {
    const { unmount } = renderOffer({}, true);
    expect(
      screen.getByRole('button', { name: 'Reportar coincidencia' }),
    ).toBeVisible();
    unmount();
    renderOffer({}, false);
    expect(
      screen.queryByRole('button', { name: 'Reportar coincidencia' }),
    ).not.toBeInTheDocument();
  });

  it('does not offer to report an unclassified offer', () => {
    renderOffer({ level: null, evidence: null }, true);
    expect(
      screen.queryByRole('button', { name: 'Reportar coincidencia' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Sin clasificar')).toBeVisible();
  });
});

describe('OfferCard data origin (HU-042)', () => {
  it('Sin distinción visual del pago: shows only where the data comes from', () => {
    const { container, unmount } = renderOffer({
      dataOrigin: 'SUPPLIER_STORE',
    });
    expect(screen.getByTestId('data-origin')).toHaveTextContent(
      'Datos de la tienda del proveedor',
    );
    unmount();
    const second = renderOffer({ dataOrigin: 'PUBLIC_SITE' });
    expect(screen.getByTestId('data-origin')).toHaveTextContent(
      'Datos públicos del sitio',
    );
    // Nothing about payment, subscription or who is an associate.
    expect(second.container.textContent ?? '').not.toMatch(
      /suscri|patrocin|destacad|pago|asociad|premium/i,
    );
    expect(container).toBeDefined();
  });
});
