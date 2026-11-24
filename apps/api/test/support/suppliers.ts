import { extractToken } from '../../src/identity/infrastructure/mail/in-memory-mailer.js';
import { computeCheckDigit } from '../../src/clinics/domain/rut.js';
import type { SupplierRole } from '@dentsupply/db';
import { uniqueEmail, type TestApp } from './app.js';
import { signedInUser, type Actor } from './clinics.js';
import { DAY_MS } from './clock.js';

let rutCounter = 0;

/** A valid (módulo 11) company RUT, unique per call: "76123456-0". */
export function uniqueRut(): string {
  rutCounter += 1;
  const body = String(76_000_000 + rutCounter * 7 + (Date.now() % 1000) * 1000);
  return `${body}-${computeCheckDigit(body)}`;
}

/** A signed-in verified SUPPLIER account (no specialty). */
export async function supplierUser(
  t: TestApp,
  name = 'Marcela Proveedora',
  email?: string,
): Promise<Actor> {
  return signedInUser(t, {
    name,
    accountType: 'SUPPLIER',
    specialty: null,
    ...(email ? { email } : {}),
  });
}

export function requestBody(overrides: Record<string, unknown> = {}) {
  return {
    legalName: 'Dental Insumos SpA',
    rut: uniqueRut(),
    website: 'https://insumos.example.cl',
    contactName: 'Marcela Proveedora',
    contactPhone: '+56 9 1234 5678',
    platform: 'SHOPIFY',
    message: 'Queremos publicar nuestro catálogo',
    ...overrides,
  };
}

/** A PLATFORM_ADMIN staff account (a PROFESSIONAL account holding the role). */
export async function platformAdmin(
  t: TestApp,
  name = 'Admin de Plataforma',
): Promise<Actor> {
  const admin = await signedInUser(t, { name });
  await t.prisma.platformRoleAssignment.create({
    data: { userId: admin.userId, role: 'PLATFORM_ADMIN' },
  });
  return admin;
}

/**
 * Creates an approved supplier directly in the database (the approval flow has
 * its own tests): the owner becomes OWNER and, when `subscribed`, a period
 * around "now" is registered.
 */
export async function createSupplier(
  t: TestApp,
  owner: Actor,
  options: { name?: string; subscribed?: boolean } = {},
): Promise<{ supplierId: string; ownerMembershipId: string }> {
  const subscribed = options.subscribed ?? true;
  const supplier = await t.prisma.supplier.create({
    data: {
      name: options.name ?? 'Proveedor Alfa SpA',
      kind: 'ASSOCIATE',
      status: subscribed ? 'ACTIVE' : 'SUSPENDED',
      subscriptionManaged: true,
      rut: uniqueRut(),
      website: 'https://alfa.example.cl',
      contactName: 'Contacto Alfa',
      contactPhone: '+56 9 8765 4321',
      platform: 'SHOPIFY',
    },
  });
  const membership = await t.prisma.supplierMembership.create({
    data: { supplierId: supplier.id, userId: owner.userId, role: 'OWNER' },
  });
  if (subscribed) {
    const now = t.clock.now().getTime();
    await t.prisma.subscriptionPeriod.create({
      data: {
        supplierId: supplier.id,
        startsAt: new Date(now - 30 * DAY_MS),
        endsAt: new Date(now + 365 * DAY_MS),
        paymentReference: 'PAGO-INICIAL',
      },
    });
  }
  return { supplierId: supplier.id, ownerMembershipId: membership.id };
}

/** Adds a SUPPLIER account to a supplier directly in the database. */
export async function addSupplierMember(
  t: TestApp,
  supplierId: string,
  member: Actor,
  role: SupplierRole,
): Promise<string> {
  const row = await t.prisma.supplierMembership.create({
    data: { supplierId, userId: member.userId, role },
  });
  return row.id;
}

/** Invites by email through the API and returns the raw link token. */
export async function inviteToSupplier(
  t: TestApp,
  owner: Actor,
  supplierId: string,
  email: string,
  role: SupplierRole = 'VIEWER',
): Promise<{ token: string; invitationId: string }> {
  t.mailer.clear();
  const res = await owner
    .req('post', `/suppliers/${supplierId}/invitations`, { email, role })
    .expect(202);
  return {
    token: extractToken(t.mailer.last(email.trim().toLowerCase())),
    invitationId: res.body.invitation.id as string,
  };
}

/** A private integration (+ opaque encrypted credentials) of a supplier. */
export async function createPrivateSource(
  t: TestApp,
  supplierId: string,
  options: { kind?: 'SHOPIFY' | 'WOOCOMMERCE'; name?: string } = {},
): Promise<{ sourceId: string; credentialId: string }> {
  const source = await t.prisma.source.create({
    data: {
      supplierId,
      name: options.name ?? 'Tienda Shopify',
      kind: options.kind ?? 'SHOPIFY',
      isPrivateIntegration: true,
    },
  });
  const credential = await t.prisma.sourceCredential.create({
    data: { sourceId: source.id, ciphertext: 'opaque-encrypted-payload' },
  });
  return { sourceId: source.id, credentialId: credential.id };
}

/** `YYYY-MM-DDTHH:mm` of America/Santiago for an instant. */
export function santiagoLocal(date: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Santiago',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export { uniqueEmail };
