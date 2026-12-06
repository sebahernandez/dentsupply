#!/usr/bin/env node
import { userInfo } from 'node:os';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { createPrismaClient } from '@dentsupply/db';
import { resolveRepoPath, resolveUserPath } from './cli-paths.js';
import {
  CsvConvertError,
  convertCsv,
  parseDelimiterOption,
  parseHeaderMap,
} from './domain/csv-converter.js';
import { IngestionService } from './application/ingestion-service.js';
import { RenormalizationService } from './application/renormalization-service.js';
import { SupplierSuspensionService } from './application/supplier-suspension-service.js';
import { CanonicalLoader } from './infrastructure/canonical-loader.js';
import { MatchingService } from './infrastructure/matching-service.js';
import {
  PlatformRoleError,
  PlatformRoles,
  parsePlatformRole,
} from './infrastructure/platform-roles.js';
import { loadBrandDictionaryFromPath } from './infrastructure/brand-dictionary-file.js';
import { FileImportFeed } from './infrastructure/file-feed.js';
import { defaultMapperRegistry } from './infrastructure/mappers.js';
import { RemapService } from './infrastructure/remap-service.js';
import { PrismaAuditLog } from './infrastructure/prisma-audit-log.js';
import { PrismaCatalogStore } from './infrastructure/prisma-catalog-store.js';

const USAGE = `Usage: dentsupply-catalog <command> [options]

  convert-csv      --file <in.csv> --out <out.json> [--map <map.json>]
                   [--delimiter ,|;|tab] [--currency CLP] [--complete true|false]
                   (supplier CSV -> FILE_IMPORT json; default columns are the pilot
                   template headers; prices are passed through untouched; no DATABASE_URL)
  load-brands      [--file data/catalog/brands.json]
  register-source  --supplier-name <name> --supplier-kind ASSOCIATE|EXTERNAL
                   --source-name <name> [--private]
                   (creates a supplier and a FILE_IMPORT source; prints their ids)
  run-sync         --source <sourceId> --file <items.json>
  renormalize      [--source <sourceId>]
  remap            --source <sourceId> [--force]
                   (re-derives the publications of a source from their latest
                   stored original with the current mapper; never touches
                   versions, manual overrides or manual links)
  suspend-supplier --supplier <supplierId>
  load-canonical   [--file data/catalog/canonical.json] [--no-match]
                   (creates/updates categories, products and variants; then re-matches)
  match            [--source <sourceId>]
  grant-role       --email <email> --role CATALOG_REVIEWER|PLATFORM_ADMIN
  revoke-role      --email <email> --role CATALOG_REVIEWER|PLATFORM_ADMIN
  list-roles

DATABASE_URL must point to the database.`;

// Typed paths resolve against where the user ran pnpm (INIT_CWD); defaults that
// live in the repository resolve against the workspace root.
const fromUserDir = (path: string) => resolveUserPath(path);
const fromRepoRoot = (path: string) => resolveRepoPath(path);

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

/** Who ran the script: recorded in the audit trail of role changes. */
const operator = () => {
  try {
    return userInfo().username;
  } catch {
    return 'unknown';
  }
};

async function convertCsvCommand(values: {
  file?: string | undefined;
  out?: string | undefined;
  map?: string | undefined;
  delimiter?: string | undefined;
  currency?: string | undefined;
  complete?: string | undefined;
}): Promise<number> {
  if (!values.file || !values.out) {
    process.stderr.write(`${USAGE}\n`);
    return 1;
  }
  if (
    values.complete !== undefined &&
    values.complete !== 'true' &&
    values.complete !== 'false'
  ) {
    process.stderr.write('--complete must be true or false\n');
    return 1;
  }
  const map = values.map
    ? parseHeaderMap(
        JSON.parse(await readFile(fromUserDir(values.map), 'utf8')) as unknown,
      )
    : undefined;
  const result = convertCsv(await readFile(fromUserDir(values.file)), {
    ...(map ? { map } : {}),
    ...(values.delimiter
      ? { delimiter: parseDelimiterOption(values.delimiter) }
      : {}),
    ...(values.currency ? { currency: values.currency } : {}),
    ...(values.complete ? { complete: values.complete === 'true' } : {}),
  });
  const out = fromUserDir(values.out);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(result.output, null, 2)}\n`, 'utf8');
  // Counts only: prices and other values are never printed.
  print({ ...result.summary, out });
  return 0;
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h') {
    process.stdout.write(`${USAGE}\n`);
    return command ? 0 : 1;
  }
  const { values } = parseArgs({
    args: rest,
    options: {
      file: { type: 'string' },
      source: { type: 'string' },
      supplier: { type: 'string' },
      'supplier-name': { type: 'string' },
      'supplier-kind': { type: 'string' },
      'source-name': { type: 'string' },
      private: { type: 'boolean', default: false },
      'no-match': { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      email: { type: 'string' },
      role: { type: 'string' },
      out: { type: 'string' },
      map: { type: 'string' },
      delimiter: { type: 'string' },
      currency: { type: 'string' },
      complete: { type: 'string' },
    },
  });

  if (command === 'convert-csv') return convertCsvCommand(values);

  const prisma = createPrismaClient();
  try {
    const store = new PrismaCatalogStore(prisma);
    const audit = new PrismaAuditLog(prisma);
    switch (command) {
      case 'load-brands': {
        print(
          await loadBrandDictionaryFromPath(
            prisma,
            values.file
              ? fromUserDir(values.file)
              : fromRepoRoot('data/catalog/brands.json'),
          ),
        );
        return 0;
      }
      case 'register-source': {
        const kind = values['supplier-kind'];
        if (
          !values['supplier-name'] ||
          !values['source-name'] ||
          (kind !== 'ASSOCIATE' && kind !== 'EXTERNAL')
        ) {
          process.stderr.write(`${USAGE}\n`);
          return 1;
        }
        const supplier = await prisma.supplier.create({
          data: { name: values['supplier-name'], kind },
        });
        const source = await prisma.source.create({
          data: {
            supplierId: supplier.id,
            name: values['source-name'],
            kind: 'FILE_IMPORT',
            isPrivateIntegration: values.private,
          },
        });
        print({ supplierId: supplier.id, sourceId: source.id });
        return 0;
      }
      case 'run-sync': {
        if (!values.source || !values.file) {
          process.stderr.write(`${USAGE}\n`);
          return 1;
        }
        const service = new IngestionService({ store, audit });
        const summary = await service.runSync(
          values.source,
          new FileImportFeed(fromUserDir(values.file)),
        );
        print(summary);
        return summary.status === 'FAILED' ? 2 : 0;
      }
      case 'renormalize': {
        const service = new RenormalizationService({ store });
        print(
          await service.renormalize(
            values.source ? { sourceId: values.source } : {},
          ),
        );
        return 0;
      }
      case 'remap': {
        if (!values.source) {
          process.stderr.write(`${USAGE}\n`);
          return 1;
        }
        const summary = await new RemapService({
          store,
          audit,
          mappers: defaultMapperRegistry(),
        }).remapSource(values.source, { force: values.force });
        // Links are re-evaluated afterwards; manual ones are preserved.
        const matching = await new MatchingService({
          prisma,
          audit,
        }).matchSource(values.source);
        print({ ...summary, matching });
        return 0;
      }
      case 'suspend-supplier': {
        if (!values.supplier) {
          process.stderr.write(`${USAGE}\n`);
          return 1;
        }
        print(
          await new SupplierSuspensionService({ store, audit }).suspend(
            values.supplier,
          ),
        );
        return 0;
      }
      case 'load-canonical': {
        const loader = new CanonicalLoader(prisma);
        const result = await loader.loadFromPath(
          values.file
            ? fromUserDir(values.file)
            : fromRepoRoot('data/catalog/canonical.json'),
          operator(),
        );
        // Variants may have changed: re-evaluate every publication.
        const matching =
          result.changed && !values['no-match']
            ? await new MatchingService({ prisma, audit }).matchAll()
            : null;
        print({ ...result, matching });
        return 0;
      }
      case 'match': {
        const matching = new MatchingService({ prisma, audit });
        print(
          values.source
            ? await matching.matchSource(values.source)
            : await matching.matchAll(),
        );
        return 0;
      }
      case 'grant-role':
      case 'revoke-role': {
        if (!values.email || !values.role) {
          process.stderr.write(`${USAGE}\n`);
          return 1;
        }
        const roles = new PlatformRoles(prisma);
        const role = parsePlatformRole(values.role);
        print(
          command === 'grant-role'
            ? await roles.grant(values.email, role, operator())
            : await roles.revoke(values.email, role, operator()),
        );
        return 0;
      }
      case 'list-roles': {
        print(await new PlatformRoles(prisma).list());
        return 0;
      }
      default:
        process.stderr.write(`Unknown command: ${command}\n${USAGE}\n`);
        return 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    if (
      error instanceof PlatformRoleError ||
      error instanceof CsvConvertError
    ) {
      process.stderr.write(
        error instanceof CsvConvertError
          ? `${error.name}: ${error.message}\n`
          : `${error.code}: ${error.message}\n`,
      );
      process.exit(1);
    }
    process.stderr.write(
      `${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}\n`,
    );
    process.exit(1);
  },
);
