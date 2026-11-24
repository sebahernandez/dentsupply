import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import type { SearchResponse } from '@/lib/api/types';
import { FiltersPanel } from './filters-panel';
import { describeResultCount } from './labels';
import { Pagination } from './pagination';
import {
  AlternativesSection,
  UnclassifiedGroup,
  VariantGroup,
} from './result-groups';
import { EmptyResults } from './search-states';
import { buildSearchHref, hasFilters, type SearchInput } from './search-params';

/** What the search found: coverage, filters, groups, alternatives, pages. */
export function ResultsView({
  response,
  input,
  canReport,
  onFiltersChange,
}: {
  response: SearchResponse;
  input: SearchInput;
  canReport: boolean;
  onFiltersChange: (next: Pick<SearchInput, 'brand' | 'attributes'>) => void;
}) {
  const empty = response.total === 0;
  const hasAlternatives = response.alternatives.items.length > 0;
  const filtered = hasFilters(input);

  return (
    <div className="grid gap-5">
      <p
        role="status"
        aria-live="polite"
        className="text-sm text-muted-foreground"
        data-testid="result-count"
      >
        {describeResultCount(response.total)}
        {response.totalPages > 1
          ? ` · página ${response.page} de ${response.totalPages}`
          : ''}
      </p>
      {response.coverage === 'partial' ? (
        <Alert data-testid="partial-coverage">
          <AlertTitle>La cobertura puede estar incompleta</AlertTitle>
          <AlertDescription>
            La última sincronización falló en{' '}
            {response.partialSources
              .map((source) => `${source.name} (${source.supplierName})`)
              .join(', ')}
            . Sus ofertas se muestran con la fecha de su última verificación
            exitosa y marcadas como desactualizadas.
          </AlertDescription>
        </Alert>
      ) : null}
      <FiltersPanel
        facets={response.facets}
        selected={{ brand: input.brand, attributes: input.attributes }}
        onChange={onFiltersChange}
      />
      {empty ? (
        <EmptyResults
          query={input.query}
          filtered={filtered}
          onClearFilters={() =>
            onFiltersChange({ brand: undefined, attributes: {} })
          }
        />
      ) : (
        <section aria-labelledby="results-heading" className="grid gap-3">
          <h2 id="results-heading" className="font-heading text-lg">
            Resultados
          </h2>
          {response.results.map((group) =>
            group.kind === 'VARIANT' ? (
              <VariantGroup
                key={group.id}
                group={group}
                canReport={canReport}
              />
            ) : (
              <UnclassifiedGroup
                key={group.id}
                group={group}
                canReport={canReport}
              />
            ),
          )}
        </section>
      )}
      {hasAlternatives ? (
        <AlternativesSection
          items={response.alternatives.items}
          canReport={canReport}
        />
      ) : null}
      <Pagination
        page={response.page}
        totalPages={response.totalPages}
        hrefFor={(page) => buildSearchHref({ ...input, page })}
      />
    </div>
  );
}
