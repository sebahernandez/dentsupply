import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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
    expect(screen.getByText('En stock (12)')).toBeVisible();
    expect(screen.getByText('Despacho en 48 horas')).toBeVisible();
  });

  it('never invents a price, a stock or a shipping cost', () => {
    renderOffer({
      price: null,
      taxStatus: 'UNKNOWN',
      stockState: 'UNKNOWN',
      stockReported: null,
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
