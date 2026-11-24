import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { OfferView, PriceHistoryEntry } from '@/lib/api/types';
import { OfferSummary } from './offer-summary';
import { PriceHistory } from './price-history-view';
import { Provenance } from './versions-view';

const offer: OfferView = {
  price: '12990',
  currency: 'CLP',
  currencyDeclared: 'CLP',
  taxStatus: 'INCLUDED',
  stockState: 'IN_STOCK',
  stockReported: '12',
  stockQuantity: '12',
  inventoryTracked: true,
  stock: { state: 'REPORTED', availability: 'AVAILABLE' },
  stale: false,
  shipping: null,
  verifiedAt: '2026-11-20T15:30:00.000Z',
  validFrom: '2026-11-01T10:00:00.000Z',
};

describe('OfferSummary (equipo)', () => {
  it('muestra disponibilidad declarada, cantidad exacta y stock derivado', () => {
    render(<OfferSummary offer={offer} />);
    const box = screen.getByTestId('offer');
    expect(box).toHaveTextContent('Disponibilidad declarada');
    expect(box).toHaveTextContent('En stock');
    expect(box).toHaveTextContent('Cantidad: 12');
    expect(box).toHaveTextContent('Disponible según el proveedor');
    expect(screen.queryByTestId('stale-badge')).not.toBeInTheDocument();
  });

  it('omite la cantidad cuando no hay y marca la oferta desactualizada', () => {
    render(
      <OfferSummary
        offer={{
          ...offer,
          stockQuantity: null,
          stale: true,
          stock: { state: 'STALE', availability: null },
        }}
      />,
    );
    expect(screen.queryByText(/Cantidad:/)).not.toBeInTheDocument();
    expect(screen.getByTestId('stale-badge')).toHaveTextContent(
      'Desactualizado',
    );
    expect(screen.getByTestId('offer')).toHaveTextContent(
      'Stock desactualizado',
    );
  });
});

describe('PriceHistory', () => {
  const entries: PriceHistoryEntry[] = [
    {
      price: '11990',
      currency: 'CLP',
      taxStatus: 'EXCLUDED',
      stockReported: '3',
      stockState: 'IN_STOCK',
      validFrom: '2026-10-01T10:00:00.000Z',
      validTo: '2026-11-01T10:00:00.000Z',
    },
    {
      price: null,
      currency: null,
      taxStatus: 'UNKNOWN',
      stockReported: null,
      stockState: 'UNKNOWN',
      validFrom: '2026-09-01T10:00:00.000Z',
      validTo: '2026-10-01T10:00:00.000Z',
    },
  ];

  it('muestra una fila por valor anterior con precio, IVA y vigencia', () => {
    render(<PriceHistory entries={entries} />);
    const rows = screen.getAllByTestId('price-history-entry');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('11990 CLP')).toBeVisible();
    expect(within(rows[0]).getByText('IVA no incluido')).toBeVisible();
    expect(rows[0]).toHaveTextContent(/Desde .+ hasta /);
    expect(within(rows[1]).getByText('Precio por consultar')).toBeVisible();
    expect(within(rows[1]).getByText('IVA desconocido')).toBeVisible();
  });

  it('avisa cuando no hay valores anteriores', () => {
    render(<PriceHistory entries={[]} />);
    expect(
      screen.getByText('Aún no hay valores anteriores de esta oferta.'),
    ).toBeVisible();
    expect(screen.queryByTestId('price-history')).not.toBeInTheDocument();
  });
});

describe('Provenance', () => {
  it('muestra la procedencia como texto, sin enlaces', () => {
    render(
      <Provenance
        provenance={{
          sourceKind: 'SHOPIFY',
          endpoint: 'javascript:alert(1)<img src=x>',
          apiVersion: '2024-10',
          fetchedAt: '2026-11-20T15:30:00.000Z',
          mapperVersion: 'shopify@3',
        }}
      />,
    );
    const box = screen.getByTestId('provenance');
    expect(box).toHaveTextContent('Shopify');
    expect(box).toHaveTextContent('javascript:alert(1)<img src=x>');
    expect(box).toHaveTextContent('2024-10');
    expect(box).toHaveTextContent('shopify@3');
    expect(box.querySelector('a, img')).toBeNull();
  });

  it('dice que no hay datos de procedencia', () => {
    render(
      <Provenance
        provenance={{
          sourceKind: null,
          endpoint: null,
          apiVersion: null,
          fetchedAt: null,
          mapperVersion: null,
        }}
      />,
    );
    expect(screen.getByText('Sin datos de procedencia')).toBeVisible();
  });
});
