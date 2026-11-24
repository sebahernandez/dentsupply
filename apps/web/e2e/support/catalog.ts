import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { searchBrands, searchCanonical, seedSearchData } from './search-seed';

// Seeds the catalog of the e2e database through the same admin CLI that
// operators use (`pnpm --filter @dentsupply/catalog cli ...`). Everything here
// is fictitious data.

export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ??
  'postgresql://dentsupply:dentsupply@localhost:5432/dentsupply_web_e2e';

const repoRoot = resolve(__dirname, '../../../..');

/** Runs one catalog CLI command against the e2e database. */
export function catalogCli(args: string[]): string {
  return execFileSync(
    'pnpm',
    ['--silent', '--filter', '@dentsupply/catalog', 'cli', ...args],
    {
      cwd: repoRoot,
      env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
}

/** Grants CATALOG_REVIEWER the way operators do: with the server script. */
export function grantReviewer(email: string): void {
  catalogCli(['grant-role', '--email', email, '--role', 'CATALOG_REVIEWER']);
}

/** Titles of the seeded publications, one per scenario. */
export const SEEDED = {
  link: 'Resina Ejemplo Flow A2 jeringa 4 g Alfa',
  linkNoReason: 'Resina Ejemplo Flow A2 jeringa 4 g Beta',
  pack: 'Resina Ejemplo Flow A2 jeringa 4 g Gamma',
  packRevert: 'Resina Ejemplo Flow A2 jeringa 4 g Delta',
  linkRevert: 'Resina Ejemplo Flow A2 jeringa 4 g Epsilon',
  tie: 'Resina Ejemplo Flow A2 jeringa Zeta',
  conflict: 'Producto Eta',
  price: 'Anestesia Ejemplo 2% caja 50 carpules 1,8 ml Theta',
  clean: 'Anestesia Ejemplo 2% caja 50 carpules 1,8 ml Iota',
  hostile: 'Resina Ejemplo Flow A2 jeringa 4 g Kappa',
  reported: 'Resina Ejemplo Flow A3 jeringa 4 g Lambda',
  reportedDialog: 'Resina Ejemplo Flow A3 jeringa 4 g Mu',
} as const;

export const HOSTILE_DESCRIPTION =
  '<script>window.__xss = 1</script><img src=x onerror="window.__xss = 1"><b>negrita</b>';

const item = (
  id: string,
  title: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  sku: `E2E-${id}`,
  url: `https://tienda.example.test/e2e/${id}`,
  title,
  brand: 'Marca Ejemplo A',
  price: '8500',
  currency: 'CLP',
  priceIncludesTax: true,
  stock: 12,
  ...extra,
});

function seedItems() {
  const fillers = ['Uno', 'Dos', 'Tres', 'Cuatro', 'Cinco', 'Seis'].map(
    (name, index) =>
      item(`filler-${index}`, `Caja x 50 carpules x 100 Relleno ${name}`, {}),
  );
  return [
    item('link', SEEDED.link, { price: undefined, stock: undefined }),
    item('link-noreason', SEEDED.linkNoReason),
    item('pack', SEEDED.pack),
    item('pack-revert', SEEDED.packRevert),
    item('link-revert', SEEDED.linkRevert),
    item('tie', SEEDED.tie),
    item('conflict', SEEDED.conflict, {
      brand: 'Marca Ejemplo B',
      gtin: '7800000000016',
    }),
    item('price', SEEDED.price, { price: '12.990' }),
    item('clean', SEEDED.clean, { price: '12990', stock: 25 }),
    // No price, stock or shipping declared; hostile markup in the original.
    item('hostile', SEEDED.hostile, {
      description: HOSTILE_DESCRIPTION,
      price: undefined,
      priceIncludesTax: undefined,
      stock: undefined,
    }),
    item('reported', SEEDED.reported),
    item('reported-dialog', SEEDED.reportedDialog),
    ...fillers,
  ];
}

/** Wipes the catalog of the e2e database and seeds it again. */
export async function seedCatalog(): Promise<void> {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    await client.query(
      'TRUNCATE TABLE suppliers, brands, canonical_categories CASCADE',
    );
  } finally {
    await client.end();
  }

  const dir = mkdtempSync(join(tmpdir(), 'dentsupply-e2e-'));
  mkdirSync(dir, { recursive: true });
  const itemsFile = join(dir, 'items.json');
  writeFileSync(
    itemsFile,
    JSON.stringify({ complete: true, items: seedItems() }),
  );

  // The repository files plus the fictitious brands and products of the search
  // tests (loading a file that omits entries would deactivate them).
  const brandsFile = join(dir, 'brands.json');
  const canonicalFile = join(dir, 'canonical.json');
  writeFileSync(brandsFile, JSON.stringify(searchBrands(repoRoot)));
  writeFileSync(canonicalFile, JSON.stringify(searchCanonical(repoRoot)));
  catalogCli(['load-brands', '--file', brandsFile]);
  catalogCli(['load-canonical', '--file', canonicalFile]);
  const registered = JSON.parse(
    catalogCli([
      'register-source',
      '--supplier-name',
      'Proveedor E2E',
      '--supplier-kind',
      'EXTERNAL',
      '--source-name',
      'Archivo E2E',
    ]),
  ) as { sourceId: string };
  catalogCli([
    'run-sync',
    '--source',
    registered.sourceId,
    '--file',
    itemsFile,
  ]);
  catalogCli(['match', '--source', registered.sourceId]);

  await seedSearchData(dir, catalogCli, E2E_DATABASE_URL);
}

/** Id of a seeded publication, by its (unique) title. */
export async function publicationIdByTitle(title: string): Promise<string> {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    const result = await client.query<{ id: string }>(
      'SELECT id FROM publications WHERE title = $1',
      [title],
    );
    const row = result.rows[0];
    if (!row) throw new Error(`No seeded publication titled "${title}"`);
    return row.id;
  } finally {
    await client.end();
  }
}

/** Number of stored original versions of a publication. */
export async function versionCount(publicationId: string): Promise<{
  count: number;
  hashes: string[];
}> {
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await client.connect();
  try {
    const result = await client.query<{ contentHash: string }>(
      'SELECT "contentHash" FROM publication_versions WHERE "publicationId" = $1 ORDER BY "createdAt", id',
      [publicationId],
    );
    return {
      count: result.rowCount ?? 0,
      hashes: result.rows.map((row) => row.contentHash),
    };
  } finally {
    await client.end();
  }
}
