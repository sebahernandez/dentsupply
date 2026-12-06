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
| `url`              | Product page. Optional in supplier files; when present it must be `https://`, else the item is INVALID                        |
| `title`            | Required, else the item is INVALID                                                                                            |
| `brand`            | Brand as written at the source                                                                                                |
| `price`            | Price **per pack**: a JSON number or a plain machine decimal string (`12990`, `"12990"`, `"19.99"`). See the price rule below |
| `currency`         | ISO 4217 code (`CLP`, `USD`). Anything else is flagged, never converted                                                       |
| `priceIncludesTax` | `true` (includes VAT), `false` (excludes) or absent (unknown)                                                                 |
| `stock`            | Number, boolean or text; kept exactly as reported                                                                             |
| `shipping`         | Only when the source declares it; absent means "to confirm"                                                                   |
| `gtin`             | Barcode (GTIN/EAN/UPC) as declared; only a valid length and check digit counts as a strong identifier                         |
| `manufacturerCode` | Manufacturer part code; a strong identifier only together with a normalized brand                                             |

### Converting supplier CSV files (`convert-csv`)

Turns a supplier CSV into the import format above; it needs no database.

```sh
pnpm --filter @dentsupply/catalog cli convert-csv --file supplier.csv --out out/supplier.json \
  [--map supplier.map.json] [--delimiter ,|;|tab] [--currency CLP] [--complete true|false]
```

- Default columns are the headers of `docs/pilot/plantilla-catalogo-proveedor.csv`:
  `codigo_interno` (`id`), `nombre_producto` (`title`), `marca` (`brand`),
  `precio_por_envase` (`price`), `incluye_iva` (`priceIncludesTax`), `stock`,
  `codigo_barras_ean` (`gtin`), `codigo_fabricante` (`manufacturerCode`), `sku`,
  `url_producto` (`url`). `currency` comes from `--currency` (default `CLP`).
- `--map` is a JSON object `{ "<source header>": "<template field>" }`. Headers
  match ignoring case, accents and surrounding spaces; unmapped headers are
  listed in the summary and ignored.
- The delimiter (comma or semicolon) is auto-detected unless given. Quotes,
  escaped quotes, a UTF-8 BOM and CRLF are handled.
- `incluye_iva`: `Sí`/`Si`/`S`/`true`/`1` is `true`; `No`/`N`/`false`/`0` is
  `false`; anything else is left out (unknown).
- Prices and stock are passed through as the trimmed raw text, **never cleaned**:
  `$12.990` stays `$12.990` and ingestion flags it `AMBIGUOUS_PRICE`. Empty cells
  are omitted. Rows without `codigo_interno` are still emitted so ingestion
  stores them as `INVALID`.
- The command prints counts only (rows, emitted, missing id, missing title,
  unmapped headers), never prices.
- Typed paths resolve against the directory you ran `pnpm` from. Default paths
  (`data/catalog/brands.json`, `canonical.json`) resolve against the repository
  root, so they work from any directory.

Fictitious sample suppliers for a dry run: `examples/pilot-sim/`.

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

## `canonical.json` – canonical catalog (HU-026, HU-027)

Curated by DentSupply staff and versioned in the repository. The platform never
creates canonical products or variants from publications; matching only links
publications to what this file defines. All example data here is fictitious.

```json
{
  "version": 1,
  "categories": [
    {
      "key": "resina-compuesta",
      "name": "Resina compuesta",
      "attributes": [
        {
          "key": "shade",
          "label": "Tono",
          "type": "enum",
          "values": [{ "value": "A2", "aliases": ["A-2"] }]
        },
        {
          "key": "contentPerUnit",
          "label": "Contenido",
          "type": "content",
          "unit": "G"
        }
      ]
    }
  ],
  "products": [
    {
      "key": "resina-ejemplo-flow",
      "name": "Resina Ejemplo Flow",
      "brand": "marca-ejemplo-a",
      "line": "Ejemplo Flow",
      "lineAliases": [],
      "category": "resina-compuesta",
      "variants": [
        {
          "key": "resina-ejemplo-flow-a2-4g",
          "attributes": {
            "shade": "A2",
            "contentPerUnit": { "amount": "4", "unit": "G" }
          },
          "identifiers": {
            "gtin": ["7800000000016"],
            "manufacturerCodes": ["EJ-FLOW-A2"]
          }
        }
      ]
    }
  ]
}
```

- **Category** (`key` kebab-case): the _functional category_ assigned by staff.
  It declares the clinical attribute schema of its variants. The category is
  the only source of ALTERNATIVE (see below); it is never inferred.
- **Attributes**: `type: "enum"` has a closed list of allowed `values`, each
  with optional `aliases` that are recognized in titles (whole tokens, case and
  accents ignored; two values may not share an alias). `type: "content"` is
  always keyed `contentPerUnit`, has a base `unit` (`G`, `ML`, `MM`, `UNIT`)
  and is read from the publication's normalization, not from the title.
- **Product**: `brand` is a brand slug from `brands.json` (load brands first),
  `line` (+ `lineAliases`) is matched inside titles. A line is unique per brand.
- **Variant** = clinical identity (its attribute values). **Pack size is not part
  of the variant**: the same variant sold as 10 or 50 units is the same variant
  and the offers are compared by price per unit. A variant needs at least one
  attribute; it may declare any subset of its category's attributes. Two
  variants of a product cannot have the same attributes. Variant `key`s are
  unique across the file and are the update key.
- **Identifiers**: `gtin` (valid length and check digit; globally unique) and
  `manufacturerCodes` (unique per brand; case, spaces and punctuation ignored).

Load it (idempotent and audited; it then re-matches all publications):

```sh
pnpm --filter @dentsupply/catalog cli load-brands
pnpm --filter @dentsupply/catalog cli load-canonical --file data/catalog/canonical.json
```

Entries that disappear from the file are **deactivated, never deleted**
(history and links are kept) and listed in the command output; they come back
when the file lists them again. Every create/update/deactivate/reactivate and
every identifier added or removed is an `audit_events` row
(`catalog.canonical.*`).

### Attribute extraction

Deterministic, from the effective normalization (`contentPerUnit`, manual
corrections included) and from allowed values/aliases found in the title. An
attribute with no allowed value in the title is **undeclared**; one with two
different allowed values is **ambiguous** and treated as undeclared. Unknown
stays unknown; nothing is guessed.

### Matching rules (`MATCHING_RULES_VERSION`, no scores)

1. Strong identifier: a valid GTIN, or a manufacturer code together with a
   normalized brand, matches a variant. No contradiction (a different normalized
   brand, or a declared attribute that differs) => **EXACT**. With a
   contradiction => no link, review reason `IDENTIFIER_CONFLICT`.
2. Otherwise, same normalized brand + product line in the title (a longer line
   such as "Flow Plus" wins over "Flow"), and no declared attribute differs:
   every attribute of the variant declared and equal => **EXACT**; at least one
   undeclared => **POSSIBLE** (the evidence lists the unconfirmed attributes).
3. A contradiction on any declared attribute discards that variant.
4. The same rule outcome for more than one variant (EXACT beats POSSIBLE) => no
   link, review reason `TIE`. No candidate => unclassified (no link, no new
   canonical product).
5. Neutrality: the matcher never receives the supplier (kind, plan, payment).

**ALTERNATIVE is not a publication link.** `AlternativesService.alternativesFor(variantId)`
returns the active variants of _other products_ (another line or brand) in the
same functional category, with their currently linked searchable publications,
each labeled `ALTERNATIVE` with the warning key
`catalog.alternative.not_clinically_equivalent`. It reads only the staff-assigned
category, never text similarity.

A publication has at most one current link (`publication_match_links` with
`validTo IS NULL`, enforced by a partial unique index). Changing it closes the
previous link (`validTo`) and keeps it. The evidence stores `rule`,
`matchedFields` (field, publication value, variant value), `unconfirmed` and
`rulesVersion`.

### Review (HU-029)

- Role `CATALOG_REVIEWER` (table `platform_role_assignments`) is granted and
  revoked only with the server script, never over HTTP:

  ```sh
  pnpm --filter @dentsupply/catalog cli grant-role --email staff@example.test --role CATALOG_REVIEWER
  pnpm --filter @dentsupply/catalog cli revoke-role --email staff@example.test --role CATALOG_REVIEWER
  ```

- Anyone without the role (signed in) gets **404**, the same as a missing route,
  so the existence of the queue is not revealed (HU-015 style); unauthenticated
  callers get 401. The role is checked on every request.
- The queue lists publications with open reasons: `UNKNOWN_PACK_SIZE`,
  `AMBIGUOUS_PRESENTATION`, `AMBIGUOUS_PRICE`, `IDENTIFIER_CONFLICT`, `TIE` and
  `USER_REPORTED`. Corrections need a non-empty reason (max 500 characters) and
  are audited with who, when, before, after and why. Manual links and manual
  normalization overrides persist across matching and renormalization until a
  reviewer reverts them. Original content is never writable: no route accepts
  it and a trigger forbids changing `publication_versions`.
- Professionals report a match as incorrect (optional comment, max 1000
  characters). A repeated open report by the same user is a no-op. The reporter
  id is stored only to de-duplicate and is never returned: the queue shows how
  many users reported and their comments.
- Saved comparisons (task 09) do not exist yet. Guarantee for them: links are
  never deleted or edited, only closed. A comparison that stores its save date
  (or link ids) can always rebuild the link valid at that moment from
  `validFrom`/`validTo`, while new searches read the current link.
