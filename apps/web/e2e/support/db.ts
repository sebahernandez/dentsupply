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

/** Mimics an account created with Google that has not chosen a specialty. */
export async function clearSpecialty(email: string): Promise<void> {
  await withClient((client) =>
    client.query('UPDATE users SET specialty = NULL WHERE email = $1', [email]),
  );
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
