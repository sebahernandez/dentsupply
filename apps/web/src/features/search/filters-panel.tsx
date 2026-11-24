'use client';

import { SelectField } from '@/components/form/fields';
import { NativeSelectOption } from '@/components/ui/native-select';
import type { SearchFacets } from '@/lib/api/types';
import type { SearchInput } from './search-params';

type Selection = Pick<SearchInput, 'brand' | 'attributes'>;

/**
 * Brand and attribute filters (HU-003): every selected filter applies at the
 * same time. The options come from the search itself, so nothing is offered
 * that the results cannot honor.
 */
export function FiltersPanel({
  facets,
  selected,
  onChange,
}: {
  facets: SearchFacets;
  selected: Selection;
  onChange: (next: Selection) => void;
}) {
  const hasBrands = facets.brands.length > 0;
  const attributes = facets.attributes.filter(
    (attribute) => attribute.values.length > 0,
  );
  if (!hasBrands && attributes.length === 0 && !selected.brand) return null;

  const active =
    Boolean(selected.brand) || Object.keys(selected.attributes).length > 0;
  return (
    <form
      aria-label="Filtros"
      className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2 lg:grid-cols-3"
      onSubmit={(event) => event.preventDefault()}
    >
      {hasBrands || selected.brand ? (
        <SelectField
          name="brand"
          label="Marca"
          value={selected.brand ?? ''}
          onChange={(event) =>
            onChange({
              ...selected,
              brand: event.target.value || undefined,
            })
          }
        >
          <NativeSelectOption value="">Todas las marcas</NativeSelectOption>
          {withSelected(
            facets.brands.map((brand) => ({
              value: brand.slug,
              text: `${brand.name} (${brand.count})`,
            })),
            selected.brand,
          ).map((option) => (
            <NativeSelectOption key={option.value} value={option.value}>
              {option.text}
            </NativeSelectOption>
          ))}
        </SelectField>
      ) : null}
      {attributes.map((attribute) => {
        const current = selected.attributes[attribute.key];
        return (
          <SelectField
            key={attribute.key}
            name={`attr-${attribute.key}`}
            label={attribute.label}
            value={current ?? ''}
            onChange={(event) => {
              const { [attribute.key]: removed, ...rest } = selected.attributes;
              void removed;
              onChange({
                ...selected,
                attributes: event.target.value
                  ? { ...rest, [attribute.key]: event.target.value }
                  : rest,
              });
            }}
          >
            <NativeSelectOption value="">Todos</NativeSelectOption>
            {withSelected(
              attribute.values.map((entry) => ({
                value: entry.value,
                text: `${entry.value} (${entry.count})`,
              })),
              current,
            ).map((option) => (
              <NativeSelectOption key={option.value} value={option.value}>
                {option.text}
              </NativeSelectOption>
            ))}
          </SelectField>
        );
      })}
      {active ? (
        <div className="flex items-end">
          <button
            type="button"
            className="text-sm underline underline-offset-4"
            onClick={() => onChange({ brand: undefined, attributes: {} })}
          >
            Limpiar filtros
          </button>
        </div>
      ) : null}
    </form>
  );
}

/** A filter coming from the URL stays selectable even if no result has it. */
function withSelected(
  options: { value: string; text: string }[],
  selected: string | undefined,
) {
  if (!selected || options.some((option) => option.value === selected)) {
    return options;
  }
  return [...options, { value: selected, text: selected }];
}
