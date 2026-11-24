# Catalog data files

Versioned inputs of the catalog pipeline (task 06a). Everything here is
**fictitious example content**: the real pilot dictionary and catalogs are
provided by the product owner and replace these files.

## `brands.json` – brand dictionary (HU-025)

```json
{
  "version": 1,
  "brands": [
    { "slug": "marca-ejemplo-a", "name": "Marca Ejemplo A", "aliases": ["MEA"] }
  ]
}
```

- `version`: file format version, currently `1`.
- `slug`: stable identifier, lowercase kebab-case, unique. It is the key used
  to update a brand; renaming a brand means changing `name`, never `slug`.
- `name`: canonical display name.
- `aliases`: other spellings. Matching ignores case, accents and punctuation
  (`"Marca-Ejemplo A"` matches `"marca ejemplo a"`), so list only real variants.
- A name or alias may belong to one brand only (after folding). The loader and
  the validator reject collisions. A raw brand that matches nothing is **not
  guessed**: the publication is stored as "unnormalized" with its raw text.

Load it (idempotent; brands missing from the file are kept, aliases missing
from the file are removed), then recompute normalizations from the stored
originals:

```sh
pnpm --filter @dentsupply/catalog cli load-brands --file data/catalog/brands.json
pnpm --filter @dentsupply/catalog cli renormalize
```

`DATABASE_URL` must be set.

## Import files (`FILE_IMPORT` sources)

A JSON array of items, or `{ "complete": boolean, "items": [...] }`. A bare
array counts as a complete run; `"complete": false` marks a partial run, which
never marks publications as missing. See `examples/import-example.json`.

| Key                | Meaning                                                                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `id`               | External identifier (string or number). Required, else the item is INVALID                                                    |
| `sku`              | Supplier SKU                                                                                                                  |
| `url`              | Product page. Must be `https://`, else the item is INVALID                                                                    |
| `title`            | Required, else the item is INVALID                                                                                            |
| `brand`            | Brand as written at the source                                                                                                |
| `price`            | Price **per pack**: a JSON number or a plain machine decimal string (`12990`, `"12990"`, `"19.99"`). See the price rule below |
| `currency`         | ISO 4217 code (`CLP`, `USD`). Anything else is flagged, never converted                                                       |
| `priceIncludesTax` | `true` (includes VAT), `false` (excludes) or absent (unknown)                                                                 |
| `stock`            | Number, boolean or text; kept exactly as reported                                                                             |
| `shipping`         | Only when the source declares it; absent means "to confirm"                                                                   |

### Price rule (never guessed)

Prices are never parsed from locale formats. In Chile `12.990` means 12990, so
a dot cannot be trusted as a decimal separator:

- Accepted: JSON numbers and strings made only of digits with an optional
  `.fraction` (`"12990"`, `"19.99"`).
- The fraction must fit the currency's ISO 4217 minor units: 0 for CLP, JPY,
  KRW and similar; 2 for USD, EUR and most others; 3 for KWD, BHD and similar;
  4 for CLF. Without a valid `currency` only whole amounts are accepted.
- Anything else is **not** rounded or reinterpreted: a string with thousands
  separators, a comma, spaces or symbols (`"$12.990"`, `"12,990"`), or too many
  fractional digits (`"12.990"` or `12.5` in CLP, `19.999` in USD). The price is
  stored as unknown ("Precio por consultar") and the publication gets the
  review reason `AMBIGUOUS_PRICE`.
- Absent, zero or negative prices are plainly unknown (no review reason).
- To send 12.990 CLP, send `12990`.

Any other key (for example `description`) is preserved untouched in the stored
original and never interpreted. Non-object entries are stored as INVALID.

Run a file locally, or through the worker queue (files must live inside
`CATALOG_IMPORT_DIR`, default `data/imports`):

```sh
pnpm --filter @dentsupply/catalog cli register-source \
  --supplier-name "Proveedor Ejemplo" --supplier-kind EXTERNAL --source-name "Archivo"
pnpm --filter @dentsupply/catalog cli run-sync --source <sourceId> --file data/catalog/examples/import-example.json
# or, with the worker running:
pnpm --filter @dentsupply/worker catalog:enqueue --source <sourceId> --file import-example.json
```
