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

/** Gives an account the PLATFORM_ADMIN role (the server script does the same). */
export async function grantPlatformAdmin(email: string): Promise<void> {
  await withClient((client) =>
    client.query(
      `INSERT INTO platform_role_assignments (id, "userId", role)
       SELECT $1, id, 'PLATFORM_ADMIN' FROM users WHERE email = $2`,
      [randomUUID(), email],
    ),
  );
}

/**
 * An approved supplier for an existing SUPPLIER account (the approval flow has
 * its own tests): the account becomes OWNER and, when `subscribed`, a period
 * around now is registered.
 */
export async function createSupplierFor(
  ownerEmail: string,
  options: { name: string; rut: string; subscribed?: boolean },
): Promise<string> {
  const subscribed = options.subscribed ?? true;
  return withClient(async (client) => {
    const supplierId = randomUUID();
    await client.query(
      `INSERT INTO suppliers (id, name, kind, status, rut, "subscriptionManaged", "updatedAt")
       VALUES ($1, $2, 'ASSOCIATE', $3::"SupplierStatus", $4, true, now())`,
      [
        supplierId,
        options.name,
        subscribed ? 'ACTIVE' : 'SUSPENDED',
        options.rut,
      ],
    );
    await client.query(
      `INSERT INTO supplier_memberships (id, "supplierId", "userId", role)
       SELECT $1, $2, id, 'OWNER' FROM users WHERE email = $3`,
      [randomUUID(), supplierId, ownerEmail],
    );
    if (subscribed) {
      await client.query(
        `INSERT INTO subscription_periods (id, "supplierId", "startsAt", "endsAt", "paymentReference")
         VALUES ($1, $2, now() - interval '1 day', now() + interval '90 days', 'PAGO-E2E')`,
        [randomUUID(), supplierId],
      );
    }
    return supplierId;
  });
}

/** Ends the subscription of a supplier yesterday (the period is over). */
export async function expireSubscription(supplierId: string): Promise<void> {
  await withClient((client) =>
    client.query(
      `UPDATE subscription_periods
         SET "startsAt" = now() - interval '60 days', "endsAt" = now() - interval '1 day'
       WHERE "supplierId" = $1`,
      [supplierId],
    ),
  );
}

/** A connected private integration with opaque stored credentials. */
export async function createPrivateIntegration(
  supplierId: string,
  options: { kind: 'SHOPIFY' | 'WOOCOMMERCE'; name: string; domain: string },
): Promise<string> {
  return withClient(async (client) => {
    const sourceId = randomUUID();
    await client.query(
      `INSERT INTO sources (id, "supplierId", name, kind, "isPrivateIntegration", status, domain, "updatedAt")
       VALUES ($1, $2, $3, $4::"SourceKind", true, 'ACTIVE', $5, now())`,
      [sourceId, supplierId, options.name, options.kind, options.domain],
    );
    await client.query(
      `INSERT INTO source_credentials (id, "sourceId", ciphertext, "updatedAt")
       VALUES ($1, $2, 'opaque-encrypted-payload', now())`,
      [randomUUID(), sourceId],
    );
    return sourceId;
  });
}

/** A finished sync run of a source, as the worker would have recorded it. */
export async function addSyncRun(
  sourceId: string,
  run: {
    status: 'COMPLETED' | 'FAILED' | 'PARTIAL';
    stopReason?: string;
    errorCode?: string;
    created?: number;
  },
): Promise<void> {
  await withClient((client) =>
    client.query(
      `INSERT INTO sync_runs (id, "sourceId", status, "startedAt", "finishedAt", "stopReason", "errorCode", created, attempt)
       VALUES ($1, $2, $3::"SyncRunStatus", now() - interval '5 minutes', now() - interval '4 minutes', $4, $5, $6, 2)`,
      [
        randomUUID(),
        sourceId,
        run.status,
        run.stopReason ?? null,
        run.errorCode ?? null,
        run.created ?? 0,
      ],
    ),
  );
}

/** No sync of the source may start for another hour (a site's Retry-After). */
export async function holdSource(sourceId: string): Promise<void> {
  await withClient((client) =>
    client.query(
      `UPDATE sources SET "syncNotBefore" = now() + interval '1 hour' WHERE id = $1`,
      [sourceId],
    ),
  );
}

/** What is stored of a source, to prove a disconnection deleted credentials. */
export async function sourceState(
  sourceId: string,
): Promise<{ status: string; credentials: number }> {
  return withClient(async (client) => {
    const source = await client.query<{ status: string }>(
      'SELECT status FROM sources WHERE id = $1',
      [sourceId],
    );
    const credentials = await client.query<{ n: string }>(
      'SELECT count(*) AS n FROM source_credentials WHERE "sourceId" = $1',
      [sourceId],
    );
    return {
      status: source.rows[0]?.status ?? 'MISSING',
      credentials: Number(credentials.rows[0]?.n ?? 0),
    };
  });
}

/** Switches the kind of a source by name (restored by the caller). */
export async function setSourceKind(
  sourceName: string,
  kind: 'PUBLIC' | 'FILE_IMPORT',
): Promise<void> {
  await withClient((client) =>
    client.query(`UPDATE sources SET kind = $2::"SourceKind" WHERE name = $1`, [
      sourceName,
      kind,
    ]),
  );
}

/** Rows that would show the secret of a Shopify app: none may contain it. */
export async function shopifyAppRowText(supplierId: string): Promise<string> {
  return withClient(async (client) => {
    const result = await client.query(
      'SELECT * FROM shopify_apps WHERE "supplierId" = $1',
      [supplierId],
    );
    return JSON.stringify(result.rows);
  });
}

/** Adds an existing SUPPLIER account to a supplier with a role. */
export async function addSupplierMembership(
  email: string,
  supplierId: string,
  role: 'OWNER' | 'MANAGER' | 'VIEWER',
): Promise<void> {
  await withClient((client) =>
    client.query(
      `INSERT INTO supplier_memberships (id, "supplierId", "userId", role)
       SELECT $1, $2, id, $4::"SupplierRole" FROM users WHERE email = $3`,
      [randomUUID(), supplierId, email, role],
    ),
  );
}

/** Forces the status of a source (e.g. REVOKED, as a 401 from the store would). */
export async function setSourceStatus(
  sourceId: string,
  status: 'ACTIVE' | 'PAUSED' | 'SUSPENDED' | 'REVOKED',
): Promise<void> {
  await withClient((client) =>
    client.query(
      `UPDATE sources SET status = $2::"SourceStatus" WHERE id = $1`,
      [sourceId, status],
    ),
  );
}
