/**
 * Audit policy (HU-059), free of I/O so it can be unit tested.
 *
 * Audit rows are stored for EVERY kind of event (security), but only some are
 * ever read back through the API. Readers use an explicit ALLOWLIST of action
 * prefixes, never a denylist: an event type nobody classified is not exposed.
 */

/**
 * Action prefixes the PLATFORM_ADMIN may read (HU-059): events about the
 * platform itself and about suppliers. Anything about professionals'
 * documents, lists, comparisons, RFQ drafts or searches is deliberately absent
 * (`auth.`, `profile.`, `session.`, `clinic.`, `comparison.`, `list.`, ...).
 */
export const PLATFORM_AUDIT_PREFIXES: readonly string[] = [
  'platform.',
  'platform_role.',
  'catalog.',
  'source.',
  'staff.',
  'subscription.',
  'supplier.',
  'supplier_request.',
  'shopify.',
];

/**
 * Action prefixes a supplier OWNER may read about their own supplier (HU-059):
 * members, roles, integrations and subscription.
 */
export const SUPPLIER_AUDIT_PREFIXES: readonly string[] = [
  'supplier.member.',
  'supplier.invitation.',
  'supplier.integration.',
  'source.',
  'subscription.',
];

export const isPlatformAuditAction = (action: string): boolean =>
  PLATFORM_AUDIT_PREFIXES.some((prefix) => action.startsWith(prefix));

export const isSupplierAuditAction = (action: string): boolean =>
  SUPPLIER_AUDIT_PREFIXES.some((prefix) => action.startsWith(prefix));

/**
 * Staff acts on suppliers under these prefixes: when the supplier reads them
 * the actor is shown as generic staff, never as a person (HU-059).
 */
export const STAFF_ACTION_PREFIXES: readonly string[] = [
  'source.',
  'subscription.period_registered',
  'supplier_request.',
  'platform.',
  'platform_role.',
  'catalog.',
];

export const isStaffAction = (action: string): boolean =>
  STAFF_ACTION_PREFIXES.some((prefix) => action.startsWith(prefix));

/** The label a supplier sees for any staff actor. */
export const STAFF_ACTOR_LABEL = 'Staff de DentSupply';

/**
 * Keys that may carry secrets or original content: tokens, keys, passwords,
 * credentials, cookies, authorization headers, signatures, URLs (they may
 * carry tokens) and raw bodies or payloads.
 */
export const SENSITIVE_KEY =
  /pass(word|wd)?|token|secret|cookie|authorization|credential|key|ciphertext|signature|hmac|url$|link$|^raw|payload|^body$|html|^content$/i;

/** A metadata string longer than this looks like original content. */
export const MAX_METADATA_STRING = 500;

/**
 * Paths of the sensitive fields found in `metadata` (empty when it is clean).
 * Checks key names at any depth and flags strings long enough to be content.
 */
export function findSensitiveMetadata(
  metadata: unknown,
  path = '',
  depth = 0,
): string[] {
  if (metadata === null || metadata === undefined) return [];
  if (typeof metadata === 'string') {
    return metadata.length > MAX_METADATA_STRING ? [path || '(root)'] : [];
  }
  if (typeof metadata !== 'object' || depth > 6) return [];
  if (Array.isArray(metadata)) {
    return metadata.flatMap((item, i) =>
      findSensitiveMetadata(item, `${path}[${i}]`, depth + 1),
    );
  }
  const found: string[] = [];
  for (const [key, value] of Object.entries(metadata)) {
    const here = path ? `${path}.${key}` : key;
    if (SENSITIVE_KEY.test(key)) found.push(here);
    found.push(...findSensitiveMetadata(value, here, depth + 1));
  }
  return found;
}

/**
 * Defense in depth at write time: drops the sensitive keys and bounds the
 * strings. The tests still fail on a sensitive key so it is fixed at its
 * source; this only makes sure it never reaches the table.
 */
export function sanitizeAuditMetadata(
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const clean = (value: unknown, depth: number): unknown => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'string') return value.slice(0, MAX_METADATA_STRING);
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    if (depth >= 4) return null;
    if (Array.isArray(value)) {
      return value.slice(0, 50).map((item) => clean(item, depth + 1));
    }
    if (typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        if (SENSITIVE_KEY.test(key)) continue;
        out[key] = clean(item, depth + 1);
      }
      return out;
    }
    return null;
  };
  return (clean(metadata ?? {}, 0) ?? {}) as Record<string, unknown>;
}
