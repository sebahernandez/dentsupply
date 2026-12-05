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
import {
  compare,
  seedOffer,
  seedVersion,
  supplier as seedSupplier,
} from '../support/comparison.js';
import {
  addSupplierMember,
  createPrivateSource,
  createSupplier,
  inviteToSupplier,
  platformAdmin,
  requestBody,
  supplierUser,
} from '../support/suppliers.js';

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
  /** A's private list with an item and an unreadable-page notice (HU-016..HU-023). */
  listId: string;
  listItemId: string;
  listWarningId: string;
  /** A's comparison run, its draft and contact channel (HU-043..HU-050). */
  runId: string;
  draftId: string;
  channelId: string;
  /** Item of A's version 2 and an offer A approved for it. */
  comparisonItemId: string;
  approvedPublicationId: string;
  /** Item of A's version 2 with two variants, one of them chosen (HU-044). */
  variantItemId: string;
  choiceVariantId: string;
  /** Supplier Alfa (owner `supplier.owner`) and its private resources (HU-041). */
  supplierId: string;
  supplierMemberId: string;
  supplierInvitationId: string;
  /** Link token of a pending supplier invitation addressed to a third email. */
  supplierToken: string;
  sourceId: string;
  /** Sources the admin routes act on (HU-030): a PUBLIC one waiting for evidence... */
  publicSourceId: string;
  /** ...an ACTIVE one to pause, and a PAUSED one to resume. */
  pauseSourceId: string;
  resumeSourceId: string;
  /** An ACTIVE source the admin revokes and one it syncs now (HU-058). */
  revokeSourceId: string;
  syncSourceId: string;
  /** A PENDING supplier request of `supplier.requester`. */
  supplierRequestId: string;
  /** PENDING requests the platform admin approves / rejects (HU-039). */
  approveRequestId: string;
  rejectRequestId: string;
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
  /** Supplier accounts and the staff admin of the supplier fixtures. */
  supplier: {
    /** OWNER of Supplier Alfa (the data under attack). */
    owner: Actor;
    /** VIEWER of Supplier Alfa. */
    viewer: Actor;
    /** OWNER of Supplier Beta, an outsider to Alfa. */
    other: Actor;
    /** SUPPLIER account with a PENDING request. */
    requester: Actor;
    /** PLATFORM_ADMIN (a professional account holding the role). */
    admin: Actor;
  };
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
  | 'staff-only'
  /** Acts on the caller's own supplier-side identity. PROFESSIONAL accounts get 403. */
  | 'supplier-self'
  /**
   * `:id` of a resource owned by one SUPPLIER account (its request). Another
   * supplier account gets a 404 identical to a missing one; PROFESSIONAL 403.
   */
  | 'supplier-owner'
  /**
   * Scoped by `:supplierId`. Outsiders (another supplier's member) get a 404
   * identical to a missing supplier, PROFESSIONAL accounts a 403, and a
   * VIEWER of the supplier a 403 unless `viewerAllowed`.
   */
  | 'supplier-tenant'
  /** Supplier invitation link addressed to someone else: rejected. */
  | 'supplier-token'
  /**
   * PLATFORM_ADMIN only. Everyone without the role gets a 404 identical to a
   * missing resource, unauthenticated callers 401, the admin is let in.
   */
  | 'platform-admin';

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
  /** supplier-tenant: a VIEWER of the supplier may use it (default: 403). */
  viewerAllowed?: boolean;
  /** supplier-tenant GET: also check the owner reads it without foreign data. */
  readableByOwner?: boolean;
  /** platform-admin: status the admin gets (default 200). */
  adminStatus?: number;
  /**
   * HU-060: required on every professional-private route (owner-resource,
   * owner-list, self-only, tenant). Declares what a SUPPLIER account, a clinic
   * ADMIN who is not the owner, and platform staff (PLATFORM_ADMIN and
   * CATALOG_REVIEWER) get. `route-coverage` fails when it is missing.
   */
  privateCases?: PrivateCases;
}

/**
 * Expected outcome for a foreign actor on a private route: an exact status
 * (404 for a private resource, 403 for a refused account type) or `own-data`
 * when the route only ever acts on the caller's own data (no 5xx, nothing of
 * A in the response, A's state unchanged).
 */
export type PrivateOutcome = number | 'own-data';

export interface PrivateCases {
  supplier: PrivateOutcome;
  clinicAdmin: PrivateOutcome;
  staff: PrivateOutcome;
}

/** The kinds of route that hold a professional's private data. */
export const PRIVATE_KINDS: readonly EndpointKind[] = [
  'owner-resource',
  'owner-list',
  'self-only',
  'tenant',
];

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

  // A's private list (HU-016..HU-023): its name and content must never leak.
  const list = await t.prisma.productList.create({
    data: {
      ownerId: a.userId,
      name: 'Lista secreta de alicia',
      status: 'READY_FOR_REVIEW',
      format: 'TEXT',
      sizeBytes: 10,
      storageKey: `lists/${a.userId}/iso/original`,
      items: {
        create: {
          position: 1,
          source: 'EXTRACTED',
          description: 'insumo secreto de alicia',
          reasons: [{ code: 'NOT_AN_ITEM', status: 'OPEN' }],
        },
      },
      warnings: { create: { code: 'UNREADABLE_PAGE', page: 3 } },
      // A confirmed version with a finished search: refresh must stay A's.
      versions: {
        create: {
          number: 1,
          itemCount: 0,
          confirmedAt: new Date(),
          searchStatus: 'DONE',
        },
      },
    },
    include: { items: true, warnings: true },
  });
  await t.storage.put(list.storageKey, new Uint8Array([1]), 'text/plain');
  const listIds = {
    listId: list.id,
    listItemId: list.items[0]!.id,
    listWarningId: list.warnings[0]!.id,
  };

  // A's comparison data (HU-043..HU-050): a version with offers, a run, its
  // selection, an RFQ draft, one approval and a supplier channel.
  const cotiza = seedSupplier('Proveedor Cotiza Secreto');
  await t.prisma.supplier.create({
    data: {
      id: cotiza.supplierId,
      name: cotiza.supplierName,
      kind: 'EXTERNAL',
    },
  });
  const channel = await t.prisma.supplierContactChannel.create({
    data: {
      supplierId: cotiza.supplierId,
      kind: 'WHATSAPP',
      value: '56977665544',
    },
  });
  const approved = seedOffer(cotiza, { level: 'POSSIBLE', price: '1000' });
  const comparisonVersion = await seedVersion(
    t,
    a,
    [
      {
        description: 'cotización secreta de alicia',
        offers: [seedOffer(cotiza, { price: '9999' }), approved],
      },
      {
        description: 'variantes secretas de alicia',
        variants: [
          [seedOffer(cotiza, { price: '4000' })],
          [seedOffer(cotiza, { price: '3000' })],
        ],
      },
    ],
    { listId: list.id, number: 2 },
  );
  await a
    .req(
      'put',
      `/lists/${list.id}/versions/2/items/${comparisonVersion.itemIds[0]}/approvals/${approved.publicationId}`,
      {},
    )
    .expect(200);
  const variantItemId = comparisonVersion.itemIds[1] as string;
  const choiceVariantId = comparisonVersion.variantIds[1]?.[0] as string;
  await a
    .req(
      'put',
      `/lists/${list.id}/versions/2/items/${variantItemId}/variant-choices`,
      { variantIds: [choiceVariantId] },
    )
    .expect(200);
  const run = (await compare(a, comparisonVersion).expect(201)).body.run;
  await a
    .req('post', `/lists/${list.id}/comparisons/${run.id}/selection`, {
      strategy: 'MIN_COST',
    })
    .expect(201);
  const draft = (
    await a
      .req('post', `/lists/${list.id}/comparisons/${run.id}/drafts`, {})
      .expect(201)
  ).body.drafts[0] as { id: string; body: string };
  const comparisonIds = {
    runId: run.id as string,
    draftId: draft.id,
    channelId: channel.id,
    comparisonItemId: comparisonVersion.itemIds[0] as string,
    approvedPublicationId: approved.publicationId,
    variantItemId,
    choiceVariantId,
  };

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

  // --- suppliers (HU-038..HU-041) ---
  const alfaOwner = await supplierUser(t, 'Dueña de Alfa Secreta');
  const alfaViewer = await supplierUser(t, 'Lector de Alfa Secreto');
  const betaOwner = await supplierUser(t, 'Dueño de Beta');
  const requester = await supplierUser(t, 'Solicitante Pendiente');
  const approveRequester = await supplierUser(t, 'Solicitante A Aprobar');
  const rejectRequester = await supplierUser(t, 'Solicitante A Rechazar');
  const admin = await platformAdmin(t, 'Admin de Plataforma');
  const alfa = await createSupplier(t, alfaOwner, {
    name: 'Proveedor Alfa Secreto SpA',
  });
  await createSupplier(t, betaOwner, { name: 'Proveedor Beta SpA' });
  const viewerMemberId = await addSupplierMember(
    t,
    alfa.supplierId,
    alfaViewer,
    'VIEWER',
  );
  void viewerMemberId;
  await t.prisma.subscriptionPeriod.updateMany({
    where: { supplierId: alfa.supplierId },
    data: { paymentReference: 'PAGO-ALFA-SECRETO' },
  });
  const alfaSource = await createPrivateSource(t, alfa.supplierId);
  await t.prisma.source.update({
    where: { id: alfaSource.sourceId },
    data: { name: 'Tienda Alfa Secreta' },
  });
  await t.prisma.sourceCredential.update({
    where: { id: alfaSource.credentialId },
    data: { ciphertext: 'ciphertext-alfa-secreto' },
  });
  const publicSource = await t.prisma.source.create({
    data: {
      supplierId: alfa.supplierId,
      name: 'Sitio público de Alfa',
      kind: 'PUBLIC',
      status: 'PENDING_VERIFICATION',
      domain: 'tienda-publica-alfa.example.test',
    },
  });
  const pauseSource = await t.prisma.source.create({
    data: {
      supplierId: alfa.supplierId,
      name: 'Fuente por pausar',
      kind: 'FILE_IMPORT',
      domain: 'por-pausar.example.test',
    },
  });
  const resumeSource = await t.prisma.source.create({
    data: {
      supplierId: alfa.supplierId,
      name: 'Fuente por reanudar',
      kind: 'FILE_IMPORT',
      status: 'PAUSED',
      statusReason: 'Mantenimiento',
      domain: 'por-reanudar.example.test',
    },
  });
  const revokeSource = await t.prisma.source.create({
    data: {
      supplierId: alfa.supplierId,
      name: 'Fuente por revocar',
      kind: 'FILE_IMPORT',
      domain: 'por-revocar.example.test',
    },
  });
  const syncSource = await t.prisma.source.create({
    data: {
      supplierId: alfa.supplierId,
      name: 'Fuente por sincronizar',
      kind: 'FILE_IMPORT',
      domain: 'por-sincronizar.example.test',
    },
  });
  const supplierInvite = await inviteToSupplier(
    t,
    alfaOwner,
    alfa.supplierId,
    uniqueEmail('invitado-alfa'),
    'MANAGER',
  );
  const submit = async (actor: Actor, legalName: string) =>
    (
      await actor
        .req('post', '/supplier-requests', requestBody({ legalName }))
        .expect(201)
    ).body.request.id as string;
  const supplierRequestId = await submit(requester, 'Empresa Pendiente SpA');
  const approveRequestId = await submit(approveRequester, 'Empresa A Aprobar');
  const rejectRequestId = await submit(rejectRequester, 'Empresa A Rechazar');
  const supplierIds = {
    supplierId: alfa.supplierId,
    supplierMemberId: alfa.ownerMembershipId,
    supplierInvitationId: supplierInvite.invitationId,
    supplierToken: supplierInvite.token,
    sourceId: alfaSource.sourceId,
    publicSourceId: publicSource.id,
    pauseSourceId: pauseSource.id,
    resumeSourceId: resumeSource.id,
    revokeSourceId: revokeSource.id,
    syncSourceId: syncSource.id,
    supplierRequestId,
    approveRequestId,
    rejectRequestId,
  };
  t.mailer.clear();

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
      ...listIds,
      ...comparisonIds,
      ...supplierIds,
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
      ...listIds,
      ...comparisonIds,
      ...supplierIds,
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
      listId: randomUUID(),
      listItemId: randomUUID(),
      listWarningId: randomUUID(),
      runId: randomUUID(),
      draftId: randomUUID(),
      channelId: randomUUID(),
      comparisonItemId: randomUUID(),
      approvedPublicationId: randomUUID(),
      variantItemId: randomUUID(),
      choiceVariantId: randomUUID(),
      supplierId: randomUUID(),
      supplierMemberId: randomUUID(),
      supplierInvitationId: randomUUID(),
      supplierToken: 'ghost-supplier-token',
      sourceId: randomUUID(),
      publicSourceId: randomUUID(),
      pauseSourceId: randomUUID(),
      resumeSourceId: randomUUID(),
      revokeSourceId: randomUUID(),
      syncSourceId: randomUUID(),
      supplierRequestId: randomUUID(),
      approveRequestId: randomUUID(),
      rejectRequestId: randomUUID(),
    },
    supplier: {
      owner: alfaOwner,
      viewer: alfaViewer,
      other: betaOwner,
      requester,
      admin,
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
      list.id,
      'Lista secreta de alicia',
      'insumo secreto de alicia',
      'cotización secreta de alicia',
      'Proveedor Cotiza Secreto',
      cotiza.supplierId,
      run.id,
      draft.id,
      draft.body,
      // Supplier Alfa's private data (must never reach another supplier).
      alfa.supplierId,
      'Proveedor Alfa Secreto SpA',
      'PAGO-ALFA-SECRETO',
      'Tienda Alfa Secreta',
      'ciphertext-alfa-secreto',
      alfaOwner.email,
      alfaViewer.email,
      supplierInvite.token,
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
    // A's private lists with items, warnings and versions (HU-016..HU-023).
    productLists: await prisma.productList.findMany({
      where: { ownerId: world.a.userId },
      include: { items: true, warnings: true, versions: true },
      orderBy: { id: 'asc' },
    }),
    versionSearchRequests: await prisma.versionSearchRequest.findMany({
      orderBy: { id: 'asc' },
    }),
    listFiles: [...world.t.storage.objects.keys()]
      .filter((key) => key.startsWith(`lists/${world.a.userId}/`))
      .sort(),
    // A's comparisons: runs, approvals, selections, drafts and their opens.
    comparisonRuns: await prisma.comparisonRun.findMany({
      where: { ownerId: world.a.userId },
      orderBy: { id: 'asc' },
    }),
    comparisonApprovals: await prisma.comparisonApproval.findMany({
      where: { ownerId: world.a.userId },
      orderBy: { id: 'asc' },
    }),
    comparisonVariantChoices: await prisma.comparisonVariantChoice.findMany({
      where: { ownerId: world.a.userId },
      orderBy: { id: 'asc' },
    }),
    comparisonSelections: await prisma.comparisonSelection.findMany({
      where: { ownerId: world.a.userId },
      orderBy: { id: 'asc' },
    }),
    rfqDrafts: await prisma.rfqDraft.findMany({
      where: { ownerId: world.a.userId },
      orderBy: { id: 'asc' },
    }),
    rfqDraftOpens: await prisma.rfqDraftOpen.findMany({
      orderBy: { id: 'asc' },
    }),
    comparisonAudit: await prisma.auditEvent.count({
      where: { action: { startsWith: 'comparison.' } },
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
    // Supplier state that a supplier route could change (HU-038..HU-041).
    suppliers: stripUpdated(
      await prisma.supplier.findMany({ orderBy: { id: 'asc' } }),
    ),
    supplierMemberships: await prisma.supplierMembership.findMany({
      orderBy: { id: 'asc' },
    }),
    supplierInvitations: await prisma.supplierInvitation.findMany({
      orderBy: { id: 'asc' },
    }),
    supplierRequests: stripUpdated(
      await prisma.supplierRequest.findMany({ orderBy: { id: 'asc' } }),
    ),
    periods: await prisma.subscriptionPeriod.findMany({
      orderBy: { id: 'asc' },
    }),
    sources: stripUpdated(
      await prisma.source.findMany({ orderBy: { id: 'asc' } }),
    ),
    credentials: stripUpdated(
      await prisma.sourceCredential.findMany({ orderBy: { id: 'asc' } }),
    ),
    // Shopify connection state a route could change (HU-031).
    shopifyApps: stripUpdated(
      await prisma.shopifyApp.findMany({ orderBy: { id: 'asc' } }),
    ),
    shopifyStates: await prisma.shopifyOAuthState.findMany({
      orderBy: { id: 'asc' },
    }),
    wooCommerceConnections: await prisma.wooCommerceConnection.findMany({
      orderBy: { id: 'asc' },
    }),
    webhookDeliveries: await prisma.webhookDelivery.findMany({
      orderBy: { id: 'asc' },
    }),
    shopifyRefreshes: await prisma.shopifyRefreshRequest.findMany({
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

/** The same request with no session at all (but a trusted Origin). */
function unauthenticatedCall(
  endpoint: IsolationEndpoint,
  ids: IdBundle,
  world: IsolationWorld,
): Test {
  const [method] = endpoint.route.split(' ');
  const request = world.t
    .http()
    [method!.toLowerCase() as 'get'](endpoint.path(ids))
    .set('Origin', 'http://localhost:3000');
  const body = endpoint.body?.(ids, world);
  return body === undefined ? request : request.send(body as object);
}

function expectNoSecrets(
  body: unknown,
  world: IsolationWorld,
  includeIdentity = true,
  /** The caller: their own name, email and id are theirs to read. */
  caller?: Actor,
): void {
  const text = JSON.stringify(body);
  const own = caller ? [caller.email, caller.name, caller.userId] : [];
  const needles = (
    includeIdentity ? [...world.secrets, ...world.identity] : world.secrets
  ).filter((needle) => !own.includes(needle));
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
    case 'supplier-self': {
      // A PROFESSIONAL account is refused by the backend (capability gate).
      for (const actor of [a, b]) {
        const res = await send(actor, endpoint, shared, world);
        expect(res.status, endpoint.route).toBe(403);
        expect(res.body.code).toBe('ACCOUNT_TYPE_NOT_ALLOWED');
      }
      const unauthenticated = await unauthenticatedCall(
        endpoint,
        shared,
        world,
      );
      expect(unauthenticated.status).toBe(401);
      break;
    }
    case 'supplier-owner': {
      const missing = await send(world.supplier.other, endpoint, ghost, world);
      expect(missing.status).toBe(404);
      // Another supplier account asking for the requester's resource.
      const real = await send(world.supplier.other, endpoint, shared, world);
      expect(real.status).toBe(404);
      expect(real.body).toEqual(missing.body);
      expectNoSecrets(real.body, world);
      for (const actor of [a, b, outsider]) {
        const res = await send(actor, endpoint, shared, world);
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('ACCOUNT_TYPE_NOT_ALLOWED');
      }
      const unauthenticated = await unauthenticatedCall(
        endpoint,
        shared,
        world,
      );
      expect(unauthenticated.status).toBe(401);
      break;
    }
    case 'supplier-tenant': {
      const { other, viewer, owner } = world.supplier;
      // Outsider (owner of ANOTHER supplier): identical to a missing supplier.
      const missing = await send(other, endpoint, ghost, world);
      expect(missing.status).toBe(404);
      const crossTenant = await send(other, endpoint, shared, world);
      expect(crossTenant.status).toBe(404);
      expect(crossTenant.body).toEqual(missing.body);
      expectNoSecrets(crossTenant.body, world);
      // A supplier member's own supplier id with a foreign resource id: 404 too.
      // PROFESSIONAL accounts never reach a supplier route.
      for (const actor of [a, b, outsider]) {
        const res = await send(actor, endpoint, shared, world);
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('ACCOUNT_TYPE_NOT_ALLOWED');
      }
      if (!endpoint.viewerAllowed) {
        const asViewer = await send(viewer, endpoint, shared, world);
        expect(asViewer.status, `${endpoint.route} as VIEWER`).toBe(403);
        expect(asViewer.body.code).toBe('SUPPLIER_PERMISSION_DENIED');
      }
      const unauthenticated = await unauthenticatedCall(
        endpoint,
        shared,
        world,
      );
      expect(unauthenticated.status).toBe(401);
      if (endpoint.readableByOwner) {
        const asOwner = await send(owner, endpoint, shared, world);
        expect(asOwner.status).toBe(200);
        // The owner's own data is theirs: only Beta's owner must never see it.
      }
      break;
    }
    case 'supplier-token': {
      // Another SUPPLIER account (verified, other email) holds a valid session.
      const res = await send(world.supplier.other, endpoint, shared, world);
      expect(res.status).toBe(endpoint.rejectedStatus ?? 403);
      for (const actor of [a, b]) {
        const professional = await send(actor, endpoint, shared, world);
        expect(professional.status).toBe(403);
        expect(professional.body.code).toBe('ACCOUNT_TYPE_NOT_ALLOWED');
      }
      const unauthenticated = await unauthenticatedCall(
        endpoint,
        shared,
        world,
      );
      expect(unauthenticated.status).toBe(401);
      break;
    }
    case 'platform-admin': {
      const { owner, other, requester } = world.supplier;
      const missing = await send(outsider, endpoint, ghost, world);
      expect(missing.status).toBe(404);
      for (const actor of [a, b, outsider, owner, other, requester]) {
        for (const ids of [shared, ghost]) {
          const res = await send(actor, endpoint, ids, world);
          expect(res.status, `${endpoint.route} as non-admin`).toBe(404);
          expect(res.body).toEqual(missing.body);
        }
      }
      const unauthenticated = await unauthenticatedCall(
        endpoint,
        shared,
        world,
      );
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

  await assertPrivateCases(endpoint, world);

  expect(await snapshot(world), `${endpoint.route} changed state`).toBe(before);

  if (endpoint.kind === 'platform-admin') {
    const res = await send(world.supplier.admin, endpoint, shared, world);
    expect(res.status, `${endpoint.route} as PLATFORM_ADMIN`).toBe(
      endpoint.adminStatus ?? 200,
    );
  }

  if (endpoint.kind === 'staff-only') {
    // The reviewer is let in (after the attacks, since this may change state).
    const res = await send(world.reviewer, endpoint, shared, world);
    expect(res.status, `${endpoint.route} as reviewer`).toBe(
      endpoint.reviewerStatus ?? 200,
    );
  }
}

/**
 * HU-060: a SUPPLIER account, a clinic ADMIN who does not own the data and
 * platform staff (PLATFORM_ADMIN, CATALOG_REVIEWER) must not reach a
 * professional's private resource. Staff never reads private data: they get
 * the same 404 as anyone else. For `tenant` routes the data is A's own clinic,
 * where B (ADMIN of the shared clinic) is an outsider.
 */
async function assertPrivateCases(
  endpoint: IsolationEndpoint,
  world: IsolationWorld,
): Promise<void> {
  if (!PRIVATE_KINDS.includes(endpoint.kind)) return;
  const cases = endpoint.privateCases;
  expect(cases, `${endpoint.route} declares no privateCases`).toBeDefined();
  const ids = endpoint.kind === 'tenant' ? world.aOnly : world.shared;
  const groups: [keyof PrivateCases, Actor[]][] = [
    ['supplier', [world.supplier.owner, world.supplier.viewer]],
    ['clinicAdmin', [world.b]],
    ['staff', [world.supplier.admin, world.reviewer]],
  ];
  for (const [who, actors] of groups) {
    const expected = cases![who];
    for (const actor of actors) {
      const res = await send(actor, endpoint, ids, world);
      const label = `${endpoint.route} as ${who}`;
      if (expected === 'own-data') {
        expect(
          res.status < 500 || res.status === 503,
          `${label} -> ${res.status}`,
        ).toBe(true);
        expectNoSecrets(res.body, world, true, actor);
        continue;
      }
      expect(res.status, label).toBe(expected);
      expectNoSecrets(res.body, world, true, actor);
      if (expected === 404) {
        // Indistinguishable from a resource that does not exist.
        const ghost = await send(actor, endpoint, world.ghost, world);
        expect(res.body, `${label} differs from a missing resource`).toEqual(
          ghost.body,
        );
      }
    }
  }
}
