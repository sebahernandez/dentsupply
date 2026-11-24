import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import type { Test } from 'supertest';
import { extractToken } from '../../src/identity/infrastructure/mail/in-memory-mailer.js';
import { uniqueEmail, type TestApp } from '../support/app.js';
import {
  addMember,
  createClinic,
  signedInUser,
  type Actor,
} from '../support/clinics.js';

/**
 * Isolation harness (HU-015). Every endpoint that is owner- or tenant-scoped
 * is registered ONCE in `endpoints.ts`; this file turns each registration into
 * assertions against a fixed world:
 *
 *   clinic  = shared clinic. A is a MEMBER (owner of the private data),
 *             B is its ADMIN, O (outsider) is not a member.
 *   aClinic = a clinic only A belongs to (A is its ADMIN). B is an outsider.
 *
 * Attacks must never change state and must be indistinguishable from asking
 * for something that does not exist.
 */

export interface IdBundle {
  userId: string;
  sessionId: string;
  clinicId: string;
  memberId: string;
  invitationId: string;
  /** Link token of a pending invitation addressed to a third email. */
  token: string;
  /** A catalog publication and a canonical variant (public data, staff routes). */
  publicationId: string;
  variantId: string;
  /** An entry of A's private search history (HU-003). */
  historyEntryId: string;
}

export interface IsolationWorld {
  t: TestApp;
  a: Actor;
  b: Actor;
  outsider: Actor;
  /** Staff member holding the CATALOG_REVIEWER platform role. */
  reviewer: Actor;
  /** Ids of A's private resources plus the shared clinic's. */
  shared: IdBundle;
  /** Ids inside the clinic that only A belongs to. */
  aOnly: IdBundle;
  /** Random ids that exist nowhere. */
  ghost: IdBundle;
  /** Strings that identify A's private data and must never reach B/O. */
  secrets: string[];
  /**
   * A's name and email. They are legitimately visible inside a shared clinic's
   * member panel, so they are only checked on owner-scoped (non-tenant) routes.
   */
  identity: string[];
}

export type EndpointKind =
  /** `:id` of a resource owned by one user. B asking for A's id gets 404. */
  | 'owner-resource'
  /** A list scoped to the caller. B's response must not contain A's data. */
  | 'owner-list'
  /** Acts on the caller's own identity only. It must never touch A's state. */
  | 'self-only'
  /** Scoped by `:clinicId`. Outsiders get a 404 identical to a missing clinic. */
  | 'tenant'
  /** Bound to a link token addressed to someone else. Must be rejected. */
  | 'token'
  /**
   * Staff-only (platform role). Everyone without the role, whoever they are,
   * gets a 404 identical to a missing resource; unauthenticated callers 401;
   * the reviewer is let in.
   */
  | 'staff-only';

export interface IsolationEndpoint {
  /** "METHOD /nest/:template", exactly as the router declares it. */
  route: string;
  kind: EndpointKind;
  /** Builds the concrete path from a bundle of ids. */
  path: (ids: IdBundle) => string;
  /** Request body, when the route takes one. */
  body?: (ids: IdBundle, world: IsolationWorld) => unknown;
  /** tenant: the route needs ADMIN, so a plain MEMBER (A) must get 403. */
  adminOnly?: boolean;
  /**
   * tenant GET: also check that ADMIN B reads the clinic without ever seeing
   * A's private data. Leave unset for mutating routes.
   */
  readableByAdmin?: boolean;
  /** token: expected rejection status for the wrong account. */
  rejectedStatus?: number;
  /** staff-only: status the reviewer gets (default 200). */
  reviewerStatus?: number;
}

/** Minimal catalog rows: one active publication and one canonical variant. */
export async function createCatalogFixture(
  t: TestApp,
): Promise<{ publicationId: string; variantId: string }> {
  const { prisma } = t;
  const brand = await prisma.brand.create({
    data: { slug: 'marca-ejemplo-a', name: 'Marca Ejemplo A' },
  });
  const category = await prisma.canonicalCategory.create({
    data: {
      key: 'resina-compuesta',
      name: 'Resina compuesta',
      attributes: [
        {
          key: 'shade',
          label: 'Tono',
          type: 'enum',
          values: [{ value: 'A2', aliases: [] }],
        },
      ],
    },
  });
  const product = await prisma.canonicalProduct.create({
    data: {
      key: 'resina-ejemplo',
      name: 'Resina Ejemplo',
      brandId: brand.id,
      productLine: 'Ejemplo Flow',
      categoryId: category.id,
    },
  });
  const variant = await prisma.canonicalVariant.create({
    data: {
      key: 'resina-ejemplo-a2',
      productId: product.id,
      attributes: { shade: 'A2' },
    },
  });
  const supplier = await prisma.supplier.create({
    data: { name: 'Proveedor Ejemplo', kind: 'EXTERNAL' },
  });
  const source = await prisma.source.create({
    data: { supplierId: supplier.id, name: 'Fuente', kind: 'FILE_IMPORT' },
  });
  const publication = await prisma.publication.create({
    data: {
      supplierId: supplier.id,
      sourceId: source.id,
      externalId: 'iso-1',
      status: 'ACTIVE',
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
      brandRaw: 'Marca Ejemplo A',
      contentHash: 'hash-iso-1',
      lastSeenAt: new Date(),
      normalizerVersion: '1.0.0',
      brandMatch: 'NORMALIZED',
      brandId: brand.id,
      needsReview: ['UNKNOWN_PACK_SIZE'],
    },
  });
  const run = await prisma.syncRun.create({
    data: { sourceId: source.id, status: 'COMPLETED', complete: true },
  });
  await prisma.publicationVersion.create({
    data: {
      publicationId: publication.id,
      syncRunId: run.id,
      contentHash: 'hash-iso-1',
      raw: { id: 'iso-1', title: 'Resina Ejemplo Flow A2 jeringa 4 g' },
    },
  });
  return { publicationId: publication.id, variantId: variant.id };
}

export async function buildWorld(t: TestApp): Promise<IsolationWorld> {
  const a = await signedInUser(t, { name: 'Dra. Alicia Privada' });
  const b = await signedInUser(t, { name: 'Dr. Bruno Admin' });
  const outsider = await signedInUser(t, { name: 'Dra. Olga Ajena' });
  // A's extra session: private data that B must never reach.
  await t
    .http()
    .post('/auth/login')
    .send({ email: a.email, password: a.password })
    .expect(200);

  const reviewer = await signedInUser(t, { name: 'Revisor de Catálogo' });
  await t.prisma.platformRoleAssignment.create({
    data: { userId: reviewer.userId, role: 'CATALOG_REVIEWER' },
  });
  const catalog = await createCatalogFixture(t);
  // A's private search history: the text of the entry must never leak.
  const historyEntry = await t.prisma.searchHistoryEntry.create({
    data: {
      userId: a.userId,
      queryText: 'consulta privada de alicia',
      filters: { brand: 'marca-ejemplo-a' },
      resultCount: 3,
    },
  });

  const clinicId = await createClinic(b, { name: 'Clínica Compartida' });
  const aMembership = await addMember(t, b, clinicId, a, 'MEMBER');
  const bMembership = (
    await t.prisma.clinicMembership.findFirstOrThrow({
      where: { clinicId, userId: b.userId },
    })
  ).id;
  const aClinicId = await createClinic(a, { name: 'Clínica Solo de A' });
  const aOwnMembership = (
    await t.prisma.clinicMembership.findFirstOrThrow({
      where: { clinicId: aClinicId, userId: a.userId },
    })
  ).id;

  const pendingIn = async (admin: Actor, id: string) => {
    t.mailer.clear();
    const email = uniqueEmail('pendiente');
    const res = await admin
      .req('post', `/clinics/${id}/invitations`, { email, role: 'MEMBER' })
      .expect(202);
    return {
      invitationId: res.body.invitation.id as string,
      token: extractToken(t.mailer.last(email)),
    };
  };
  const sharedInvite = await pendingIn(b, clinicId);
  const aInvite = await pendingIn(a, aClinicId);
  const aSession = await t.prisma.session.findFirstOrThrow({
    where: { userId: a.userId },
    orderBy: { createdAt: 'asc' },
  });
  void aMembership;

  const sessions = await t.prisma.session.findMany({
    where: { userId: a.userId },
  });
  return {
    t,
    a,
    b,
    outsider,
    reviewer,
    shared: {
      userId: a.userId,
      sessionId: aSession.id,
      clinicId,
      memberId: bMembership,
      invitationId: sharedInvite.invitationId,
      token: sharedInvite.token,
      historyEntryId: historyEntry.id,
      ...catalog,
    },
    aOnly: {
      userId: a.userId,
      sessionId: aSession.id,
      clinicId: aClinicId,
      memberId: aOwnMembership,
      invitationId: aInvite.invitationId,
      token: aInvite.token,
      historyEntryId: historyEntry.id,
      ...catalog,
    },
    ghost: {
      userId: randomUUID(),
      sessionId: randomUUID(),
      clinicId: randomUUID(),
      memberId: randomUUID(),
      invitationId: randomUUID(),
      token: 'ghost-token',
      publicationId: randomUUID(),
      variantId: randomUUID(),
      historyEntryId: randomUUID(),
    },
    identity: [a.email, a.name],
    secrets: [
      ...sessions.map((s) => s.id),
      ...sessions.map((s) => s.token),
      a.userId,
      aClinicId,
      'Clínica Solo de A',
      'consulta privada de alicia',
      historyEntry.id,
    ],
  };
}

/** State that B/O must never be able to change by attacking A's data. */
export async function snapshot(world: IsolationWorld): Promise<string> {
  const { prisma } = world.t;
  const clinicIds = [world.shared.clinicId, world.aOnly.clinicId];
  const stripUpdated = <T extends { updatedAt?: Date }>(rows: T[]) =>
    rows.map(({ updatedAt: _updatedAt, ...rest }) => rest);
  return JSON.stringify({
    user: stripUpdated(
      await prisma.user.findMany({ where: { id: world.a.userId } }),
    ),
    sessions: stripUpdated(
      await prisma.session.findMany({
        where: { userId: world.a.userId },
        orderBy: { id: 'asc' },
      }),
    ),
    accounts: stripUpdated(
      await prisma.account.findMany({
        where: { userId: world.a.userId },
        orderBy: { id: 'asc' },
      }),
    ),
    tokens: await prisma.oneTimeToken.findMany({
      where: { userId: world.a.userId },
      orderBy: { id: 'asc' },
    }),
    clinics: stripUpdated(
      await prisma.clinic.findMany({
        where: { id: { in: clinicIds } },
        orderBy: { id: 'asc' },
      }),
    ),
    memberships: await prisma.clinicMembership.findMany({
      where: { clinicId: { in: clinicIds } },
      orderBy: { id: 'asc' },
    }),
    invitations: await prisma.clinicInvitation.findMany({
      where: { clinicId: { in: clinicIds } },
      orderBy: { id: 'asc' },
    }),
    // A's private search history (HU-003).
    searchHistory: await prisma.searchHistoryEntry.findMany({
      where: { userId: world.a.userId },
      orderBy: { id: 'asc' },
    }),
    // Catalog state a staff route could change (HU-029).
    publication: stripUpdated(
      await prisma.publication.findMany({
        where: { id: world.shared.publicationId },
      }),
    ),
    links: await prisma.publicationMatchLink.findMany({
      where: { publicationId: world.shared.publicationId },
      orderBy: { id: 'asc' },
    }),
    roles: await prisma.platformRoleAssignment.findMany({
      orderBy: { id: 'asc' },
    }),
    reviewAudit: await prisma.auditEvent.count({
      where: {
        action: {
          in: [
            'catalog.review.link_set',
            'catalog.review.link_reverted',
            'catalog.review.normalization_corrected',
            'catalog.review.normalization_reverted',
          ],
        },
      },
    }),
  });
}

function send(
  actor: Actor,
  endpoint: IsolationEndpoint,
  ids: IdBundle,
  world: IsolationWorld,
): Test {
  const [method, ...rest] = endpoint.route.split(' ');
  void rest;
  return actor.req(
    method!.toLowerCase() as 'get',
    endpoint.path(ids),
    endpoint.body?.(ids, world),
  );
}

function expectNoSecrets(
  body: unknown,
  world: IsolationWorld,
  includeIdentity = true,
): void {
  const text = JSON.stringify(body);
  const needles = includeIdentity
    ? [...world.secrets, ...world.identity]
    : world.secrets;
  for (const secret of needles) {
    expect(text, `response leaks ${secret}`).not.toContain(secret);
  }
}

/** Runs the assertions of one registered endpoint. */
export async function assertIsolated(
  endpoint: IsolationEndpoint,
  world: IsolationWorld,
): Promise<void> {
  const before = await snapshot(world);
  const { a, b, outsider, shared, aOnly, ghost } = world;

  switch (endpoint.kind) {
    case 'owner-resource': {
      const real = await send(b, endpoint, shared, world);
      const missing = await send(b, endpoint, ghost, world);
      expect(real.status).toBe(404);
      expect(missing.status).toBe(404);
      // Identical to a resource that does not exist: nothing tells them apart.
      expect(real.body).toEqual(missing.body);
      expectNoSecrets(real.body, world);
      const viaOutsider = await send(outsider, endpoint, shared, world);
      expect(viaOutsider.status).toBe(404);
      expect(viaOutsider.body).toEqual(missing.body);
      break;
    }
    case 'owner-list': {
      for (const actor of [b, outsider]) {
        const res = await send(actor, endpoint, shared, world);
        expect(res.status).toBe(200);
        expectNoSecrets(res.body, world);
      }
      break;
    }
    case 'self-only': {
      // Whatever the outcome for the caller, A's data must not change.
      for (const actor of [b, outsider]) {
        const res = await send(actor, endpoint, shared, world);
        expect(
          // 503 = optional integration (Google) not configured in tests.
          res.status < 500 || res.status === 503,
          `${endpoint.route} -> ${res.status}`,
        ).toBe(true);
        expectNoSecrets(res.body, world);
      }
      break;
    }
    case 'tenant': {
      // Outsiders: 404 identical to a clinic that does not exist.
      const missing = await send(outsider, endpoint, ghost, world);
      expect(missing.status).toBe(404);
      const asOutsider = await send(outsider, endpoint, shared, world);
      expect(asOutsider.status).toBe(404);
      expect(asOutsider.body).toEqual(missing.body);
      // B is ADMIN of the shared clinic but an outsider to A's own clinic.
      const crossTenant = await send(b, endpoint, aOnly, world);
      expect(crossTenant.status).toBe(404);
      expect(crossTenant.body).toEqual(missing.body);
      expectNoSecrets(crossTenant.body, world);
      if (endpoint.adminOnly) {
        // A is a plain MEMBER of the shared clinic: rejected, nothing changed.
        const asMember = await send(a, endpoint, shared, world);
        expect(asMember.status).toBe(403);
      }
      if (endpoint.readableByAdmin) {
        const asAdmin = await send(b, endpoint, shared, world);
        expect(asAdmin.status).toBe(200);
        // Name and email of members are part of the panel by design.
        expectNoSecrets(asAdmin.body, world, false);
      }
      break;
    }
    case 'staff-only': {
      const missing = await send(outsider, endpoint, ghost, world);
      expect(missing.status).toBe(404);
      for (const actor of [a, b, outsider]) {
        // Real and nonexistent ids look the same to anyone without the role,
        // and nothing about the queue or the publication is revealed.
        for (const ids of [shared, ghost]) {
          const res = await send(actor, endpoint, ids, world);
          expect(res.status).toBe(404);
          expect(res.body).toEqual(missing.body);
        }
      }
      const [method] = endpoint.route.split(' ');
      const unauthenticated = await world.t
        .http()
        [method!.toLowerCase() as 'get'](endpoint.path(shared))
        .set('Origin', 'http://localhost:3000')
        .send((endpoint.body?.(shared, world) ?? {}) as object);
      expect(unauthenticated.status).toBe(401);
      break;
    }
    case 'token': {
      // B holds a valid session but the link is addressed to someone else.
      const res = await send(b, endpoint, shared, world);
      expect(res.status).toBe(endpoint.rejectedStatus ?? 403);
      const unauthenticated = await world.t
        .http()
        .post(endpoint.path(shared))
        .set('Origin', 'http://localhost:3000')
        .send(endpoint.body?.(shared, world) as object);
      expect(unauthenticated.status).toBe(401);
      break;
    }
  }

  expect(await snapshot(world), `${endpoint.route} changed state`).toBe(before);

  if (endpoint.kind === 'staff-only') {
    // The reviewer is let in (after the attacks, since this may change state).
    const res = await send(world.reviewer, endpoint, shared, world);
    expect(res.status, `${endpoint.route} as reviewer`).toBe(
      endpoint.reviewerStatus ?? 200,
    );
  }
}
