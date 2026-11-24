import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const MIGRATIONS = fileURLToPath(
  new URL('../../../../packages/db/prisma/migrations/', import.meta.url),
);
const SUPPLIERS = '20261124180000_suppliers';
const SCRATCH_DB = 'dentsupply_migration_e2e';

const baseUrl = new URL(process.env.DATABASE_URL!);
const urlFor = (database: string) => {
  const url = new URL(baseUrl);
  url.pathname = `/${database}`;
  return url.toString();
};

const migrationSql = (name: string) =>
  readFileSync(`${MIGRATIONS}${name}/migration.sql`, 'utf8');

describe('Migración suppliers sobre las anteriores', () => {
  let db: Client;
  const ids = {
    professional: randomUUID(),
    google: randomUUID(),
    supplierId: randomUUID(),
    sourceId: randomUUID(),
  };

  beforeAll(async () => {
    const admin = new Client({ connectionString: urlFor('postgres') });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${SCRATCH_DB}`);
    await admin.query(`CREATE DATABASE ${SCRATCH_DB}`);
    await admin.end();

    db = new Client({ connectionString: urlFor(SCRATCH_DB) });
    await db.connect();
    const names = readdirSync(MIGRATIONS)
      .filter((name) => /^\d+_/.test(name))
      .sort();
    const at = names.indexOf(SUPPLIERS);
    expect(at).toBeGreaterThan(0);
    // Everything BEFORE slice 7a, then data the way the old code stored it.
    for (const name of names.slice(0, at)) await db.query(migrationSql(name));

    await db.query(
      `INSERT INTO "users" ("id","name","email","emailVerified","specialty","updatedAt") VALUES
        ($1,'Dra. Previa','previa@example.test',true,'Ortodoncia',now()),
        ($2,'Persona Google','google@example.test',true,NULL,now())`,
      [ids.professional, ids.google],
    );
    await db.query(
      `INSERT INTO "suppliers" ("id","name","kind","updatedAt") VALUES ($1,'Proveedor Previo','ASSOCIATE',now())`,
      [ids.supplierId],
    );
    await db.query(
      `INSERT INTO "sources" ("id","supplierId","name","kind","isPrivateIntegration","updatedAt")
       VALUES ($1,$2,'Fuente previa','FILE_IMPORT',true,now())`,
      [ids.sourceId, ids.supplierId],
    );

    await db.query(migrationSql(SUPPLIERS));
    // Later migrations (slice 7b: sources_sync) apply cleanly on top of it,
    // with that data in place.
    for (const name of names.slice(at + 1)) await db.query(migrationSql(name));
  });

  afterAll(async () => {
    await db?.end();
    const admin = new Client({ connectionString: urlFor('postgres') });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${SCRATCH_DB}`);
    await admin.end();
  });

  it('las cuentas existentes con especialidad pasan a PROFESSIONAL y conservan su especialidad', async () => {
    const { rows } = await db.query(
      `SELECT "accountType"::text AS type, "specialty"::text AS specialty FROM "users" WHERE "id" = $1`,
      [ids.professional],
    );
    expect(rows[0]).toEqual({ type: 'PROFESSIONAL', specialty: 'Ortodoncia' });
  });

  it('una cuenta de Google sin especialidad queda sin tipo y elegirá al completar su perfil', async () => {
    const { rows } = await db.query(
      `SELECT "accountType"::text AS type, "specialty" FROM "users" WHERE "id" = $1`,
      [ids.google],
    );
    expect(rows[0]).toEqual({ type: null, specialty: null });
  });

  it('los proveedores y fuentes anteriores siguen activos y fuera del barrido de suscripciones', async () => {
    const supplier = await db.query(
      `SELECT "status"::text AS status, "subscriptionManaged", "rut" FROM "suppliers" WHERE "id" = $1`,
      [ids.supplierId],
    );
    expect(supplier.rows[0]).toEqual({
      status: 'ACTIVE',
      subscriptionManaged: false,
      rut: null,
    });
    const source = await db.query(
      `SELECT "status"::text AS status FROM "sources" WHERE "id" = $1`,
      [ids.sourceId],
    );
    expect(source.rows[0]).toEqual({ status: 'ACTIVE' });
  });

  it('las restricciones nuevas se aplican sobre los datos migrados', async () => {
    // Immutable type.
    await expect(
      db.query(
        `UPDATE "users" SET "accountType" = 'SUPPLIER', "specialty" = NULL WHERE "id" = $1`,
        [ids.professional],
      ),
    ).rejects.toThrow(/immutable/);
    // The pending Google account can still choose once.
    await db.query(
      `UPDATE "users" SET "accountType" = 'SUPPLIER' WHERE "id" = $1`,
      [ids.google],
    );
    // A SUPPLIER has no specialty; only SUPPLIER accounts join suppliers.
    await expect(
      db.query(`UPDATE "users" SET "specialty" = 'Otra' WHERE "id" = $1`, [
        ids.google,
      ]),
    ).rejects.toThrow();
    await expect(
      db.query(
        `INSERT INTO "supplier_memberships" ("id","supplierId","userId","role") VALUES ($1,$2,$3,'OWNER')`,
        [randomUUID(), ids.supplierId, ids.professional],
      ),
    ).rejects.toThrow(/only SUPPLIER accounts/);
    await db.query(
      `INSERT INTO "supplier_memberships" ("id","supplierId","userId","role") VALUES ($1,$2,$3,'OWNER')`,
      [randomUUID(), ids.supplierId, ids.google],
    );
  });

  it('los períodos de suscripción no pueden superponerse ni terminar antes de empezar', async () => {
    const insert = (start: string, end: string) =>
      db.query(
        `INSERT INTO "subscription_periods" ("id","supplierId","startsAt","endsAt","paymentReference") VALUES ($1,$2,$3,$4,'ref')`,
        [randomUUID(), ids.supplierId, start, end],
      );
    await insert('2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z');
    await expect(
      insert('2027-01-15T00:00:00Z', '2027-03-01T00:00:00Z'),
    ).rejects.toThrow(/no_overlap/);
    await expect(
      insert('2027-03-01T00:00:00Z', '2027-03-01T00:00:00Z'),
    ).rejects.toThrow(/ends_after_start/);
    // Back-to-back periods are fine.
    await insert('2027-02-01T00:00:00Z', '2027-03-01T00:00:00Z');
  });
});
