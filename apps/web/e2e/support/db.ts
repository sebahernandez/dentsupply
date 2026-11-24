import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Direct database access, used only to reach account states that need a real
// Google sign-in (not available in e2e): an incomplete profile, a Google-only
// account, or a linked Google identity.

const databaseUrl =
  process.env.E2E_DATABASE_URL ??
  'postgresql://dentsupply:dentsupply@localhost:5432/dentsupply_web_e2e';

async function withClient<T>(
  run: (client: pg.Client) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/**
 * Mimics an account created with Google that has not completed its profile:
 * no account type and no specialty. The account type is immutable (a trigger
 * forbids changing it), so the trigger is bypassed for this one statement
 * (the e2e database role is a superuser).
 */
export async function clearSpecialty(email: string): Promise<void> {
  await withClient(async (client) => {
    await client.query("SET session_replication_role = 'replica'");
    await client.query(
      'UPDATE users SET specialty = NULL, "accountType" = NULL WHERE email = $1',
      [email],
    );
  });
}

/** The stored account type of an account (null while not chosen). */
export async function accountTypeOf(email: string): Promise<string | null> {
  return withClient(async (client) => {
    const result = await client.query<{ accountType: string | null }>(
      'SELECT "accountType" FROM users WHERE email = $1',
      [email],
    );
    return result.rows[0]?.accountType ?? null;
  });
}

/** Decides the latest supplier request of an account the way staff would. */
export async function decideSupplierRequest(
  email: string,
  status: 'REJECTED' | 'APPROVED',
  rejectionReason?: string,
): Promise<void> {
  await withClient((client) =>
    client.query(
      `UPDATE supplier_requests
         SET status = $2::"SupplierRequestStatus", "decidedAt" = now(),
             "rejectionReason" = $3, "updatedAt" = now()
       WHERE "requesterId" = (SELECT id FROM users WHERE email = $1)
         AND status = 'PENDING'`,
      [email, status, rejectionReason ?? null],
    ),
  );
}

/** Approves the request for real: supplier, OWNER membership, optional period. */
export async function approveSupplierRequest(
  email: string,
  subscribed: boolean,
): Promise<void> {
  await withClient(async (client) => {
    const request = await client.query<{
      id: string;
      requesterId: string;
      legalName: string;
      rut: string;
    }>(
      `SELECT id, "requesterId", "legalName", rut FROM supplier_requests
       WHERE "requesterId" = (SELECT id FROM users WHERE email = $1)
         AND status = 'PENDING'`,
      [email],
    );
    const row = request.rows[0]!;
    const supplierId = randomUUID();
    await client.query(
      `INSERT INTO suppliers (id, name, kind, status, rut, "subscriptionManaged", "updatedAt")
       VALUES ($1, $2, 'ASSOCIATE', $3::"SupplierStatus", $4, true, now())`,
      [supplierId, row.legalName, subscribed ? 'ACTIVE' : 'SUSPENDED', row.rut],
    );
    await client.query(
      `INSERT INTO supplier_memberships (id, "supplierId", "userId", role)
       VALUES ($1, $2, $3, 'OWNER')`,
      [randomUUID(), supplierId, row.requesterId],
    );
    if (subscribed) {
      await client.query(
        `INSERT INTO subscription_periods (id, "supplierId", "startsAt", "endsAt", "paymentReference")
         VALUES ($1, $2, now() - interval '1 day', now() + interval '90 days', 'PAGO-E2E')`,
        [randomUUID(), supplierId],
      );
    }
    await client.query(
      `UPDATE supplier_requests SET status = 'APPROVED', "decidedAt" = now(),
         "supplierId" = $2, "updatedAt" = now() WHERE id = $1`,
      [row.id, supplierId],
    );
  });
}

/** Adds a linked Google identity to an existing account. */
export async function linkGoogleIdentity(email: string): Promise<void> {
  await withClient((client) =>
    client.query(
      `INSERT INTO accounts (id, "accountId", "providerId", "userId", "createdAt", "updatedAt")
       SELECT $1, $2, 'google', id, now(), now() FROM users WHERE email = $3`,
      [randomUUID(), `google-${randomUUID()}`, email],
    ),
  );
}

/** Removes the local password so Google is the only way in. */
export async function removePassword(email: string): Promise<void> {
  await withClient((client) =>
    client.query(
      `DELETE FROM accounts WHERE "providerId" = 'credential'
       AND "userId" = (SELECT id FROM users WHERE email = $1)`,
      [email],
    ),
  );
}
