#!/usr/bin/env node
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createPrismaClient } from '@dentsupply/db';
import { IngestionService } from './application/ingestion-service.js';
import { RenormalizationService } from './application/renormalization-service.js';
import { SupplierSuspensionService } from './application/supplier-suspension-service.js';
import { loadBrandDictionaryFromPath } from './infrastructure/brand-dictionary-file.js';
import { FileImportFeed } from './infrastructure/file-feed.js';
import { PrismaAuditLog } from './infrastructure/prisma-audit-log.js';
import { PrismaCatalogStore } from './infrastructure/prisma-catalog-store.js';

const USAGE = `Usage: dentsupply-catalog <command> [options]

  load-brands      [--file data/catalog/brands.json]
  register-source  --supplier-name <name> --supplier-kind ASSOCIATE|EXTERNAL
                   --source-name <name> [--private]
                   (creates a supplier and a FILE_IMPORT source; prints their ids)
  run-sync         --source <sourceId> --file <items.json>
  renormalize      [--source <sourceId>]
  suspend-supplier --supplier <supplierId>

DATABASE_URL must point to the database.`;

// pnpm runs scripts from the package directory; INIT_CWD is where the user was.
const fromUserDir = (path: string) =>
  resolve(process.env.INIT_CWD ?? process.cwd(), path);

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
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
    },
  });

  const prisma = createPrismaClient();
  try {
    const store = new PrismaCatalogStore(prisma);
    const audit = new PrismaAuditLog(prisma);
    switch (command) {
      case 'load-brands': {
        print(
          await loadBrandDictionaryFromPath(
            prisma,
            fromUserDir(values.file ?? 'data/catalog/brands.json'),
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
    process.stderr.write(
      `${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}\n`,
    );
    process.exit(1);
  },
);
