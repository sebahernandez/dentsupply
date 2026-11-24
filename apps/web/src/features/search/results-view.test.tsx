import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  alternative,
  offer,
  response,
  unclassified,
  variant,
} from './fixtures';
import { ResultsView } from './results-view';
import {
  EmptyResults,
  QuotaExhaustedView,
  QuotaIndicator,
  SearchErrorView,
} from './search-states';

vi.mock('@/features/catalog-report/report-match-button', () => ({
  ReportMatchButton: () => <button type="button">Reportar coincidencia</button>,
}));

const input = { query: 'resina', attributes: {}, page: 1 };

function renderResults(
  data = response(),
  searchInput: Parameters<typeof ResultsView>[0]['input'] = input,
) {
  return render(
    <ResultsView
      response={data}
      input={searchInput}
      canReport={false}
      onFiltersChange={() => undefined}
    />,
  );
}

describe('ResultsView', () => {
  it('groups offers by product variant with the total in a live region', () => {
    renderResults(
      response({
        total: 21,
        totalPages: 2,
        results: [
          variant([
            offer(),
            offer({ publicationId: 'pub-2', level: 'POSSIBLE' }),
          ]),
        ],
      }),
    );
    const count = screen.getByTestId('result-count');
    expect(count).toHaveAttribute('aria-live', 'polite');
    expect(count).toHaveTextContent('21 resultados · página 1 de 2');
    const group = screen.getByTestId('variant');
    expect(
      within(group).getByRole('heading', { name: 'Resina Ejemplo Flow' }),
    ).toBeVisible();
    expect(within(group).getAllByTestId('offer')).toHaveLength(2);
  });

  it('shows unclassified results as "Sin clasificar" with no level', () => {
    renderResults(response({ results: [unclassified()] }));
    const card = screen.getByTestId('unclassified');
    expect(within(card).getByText('Sin clasificar')).toBeVisible();
    expect(within(card).queryByText(/Coincidencia/)).not.toBeInTheDocument();
  });

  it('separates alternatives and warns they are not clinical equivalents', () => {
    renderResults(
      response({
        alternatives: {
          warningKey: 'catalog.alternative.not_clinically_equivalent',
          items: [alternative()],
        },
      }),
    );
    const section = screen.getByTestId('alternatives');
    expect(screen.getByTestId('variant')).not.toContainElement(section);
    expect(
      within(section).getByTestId('alternatives-warning'),
    ).toHaveTextContent(/no son un equivalente clínico/);
    expect(within(section).getByText('Alternativa')).toBeVisible();
  });

  it('shows no alternatives section when there are none', () => {
    renderResults();
    expect(screen.queryByTestId('alternatives')).not.toBeInTheDocument();
  });

  it('names the sources that failed their last sync', () => {
    renderResults(
      response({
        coverage: 'partial',
        partialSources: [
          { name: 'Catálogo Retrasado', supplierName: 'Distribuidora X' },
        ],
      }),
    );
    expect(screen.getByTestId('partial-coverage')).toHaveTextContent(
      /Catálogo Retrasado \(Distribuidora X\)/,
    );
  });

  it('shows no coverage warning for a complete search', () => {
    renderResults();
    expect(screen.queryByTestId('partial-coverage')).not.toBeInTheDocument();
  });

  it('shows "sin resultados" for a search that found nothing', () => {
    renderResults(response({ total: 0, totalPages: 0, results: [] }));
    expect(screen.getByTestId('empty-results')).toHaveTextContent(
      'Sin resultados para «resina»',
    );
    expect(screen.queryByTestId('search-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('result-count')).toHaveTextContent(
      '0 resultados',
    );
  });

  it('links previous and next pages that keep the search', () => {
    renderResults(response({ page: 2, total: 45, totalPages: 3 }), {
      ...input,
      page: 2,
    });
    expect(screen.getByRole('link', { name: 'Anterior' })).toHaveAttribute(
      'href',
      '/search?q=resina',
    );
    expect(screen.getByRole('link', { name: 'Siguiente' })).toHaveAttribute(
      'href',
      '/search?q=resina&page=3',
    );
    expect(screen.getByTestId('page-info')).toHaveTextContent('Página 2 de 3');
  });
});

describe('error and empty states are different', () => {
  it('an error shows the reference code and a retry, never "sin resultados"', () => {
    render(
      <SearchErrorView
        message="No pudimos completar la búsqueda. Inténtalo de nuevo en un momento."
        requestId="req-abc-123"
        onRetry={() => undefined}
      />,
    );
    expect(screen.getByTestId('search-error')).toBeVisible();
    expect(screen.getByTestId('request-id')).toHaveTextContent('req-abc-123');
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeVisible();
    expect(screen.queryByText(/Sin resultados/)).not.toBeInTheDocument();
  });

  it('an error without a request id shows no reference line', () => {
    render(
      <SearchErrorView message="Sin conexión" onRetry={() => undefined} />,
    );
    expect(screen.queryByText(/Código de referencia/)).not.toBeInTheDocument();
  });

  it('an empty search has no retry and no error', () => {
    render(<EmptyResults query="zzz" filtered={false} />);
    expect(screen.getByText('Sin resultados para «zzz»')).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Reintentar' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('anonymous quota', () => {
  it('shows what is left, unobtrusively', () => {
    const { rerender } = render(
      <QuotaIndicator quota={{ limit: 2, remaining: 2 }} />,
    );
    expect(screen.getByTestId('quota')).toHaveTextContent(
      'Te quedan 2 de 2 búsquedas gratuitas.',
    );
    rerender(<QuotaIndicator quota={{ limit: 2, remaining: 1 }} />);
    expect(screen.getByTestId('quota')).toHaveTextContent(
      'Te queda 1 de 2 búsquedas gratuitas.',
    );
    rerender(<QuotaIndicator quota={{ limit: 2, remaining: 0 }} />);
    expect(screen.getByTestId('quota')).toHaveTextContent(
      'Ya usaste tus 2 búsquedas gratuitas.',
    );
    rerender(<QuotaIndicator quota={null} />);
    expect(screen.getByTestId('quota')).toBeEmptyDOMElement();
  });

  it('invites to sign up and says the query was kept for 24 hours', () => {
    render(<QuotaExhaustedView query="resina a2" pendingSaved />);
    expect(screen.getByRole('link', { name: 'Crear cuenta' })).toHaveAttribute(
      'href',
      '/sign-up?next=%2Fsearch',
    );
    expect(screen.getByRole('link', { name: 'Iniciar sesión' })).toBeVisible();
    expect(
      screen.getByText(/Guardamos tu búsqueda «resina a2» durante 24 horas/),
    ).toBeVisible();
  });

  it('does not claim the query was saved when it was not', () => {
    render(<QuotaExhaustedView query="resina a2" pendingSaved={false} />);
    expect(screen.queryByText(/Guardamos tu búsqueda/)).not.toBeInTheDocument();
  });
});
