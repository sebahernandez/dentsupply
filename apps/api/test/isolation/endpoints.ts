import type { IsolationEndpoint } from './harness.js';

/**
 * THE REGISTRY. Every controller route that is owner- or tenant-scoped is
 * registered here exactly once. See "Isolation suite" in apps/api/README.md.
 *
 *  - `route`  must match the router template ("GET /clinics/:clinicId").
 *  - `kind`   picks the assertion (see EndpointKind in harness.ts).
 *  - `path`   builds the URL from a bundle of ids (A's, the clinic's, or random).
 */
export const ISOLATION_ENDPOINTS: IsolationEndpoint[] = [
  // --- profile (owner) ---
  {
    route: 'GET /me',
    kind: 'self-only',
    privateCases: {
      supplier: 'own-data',
      clinicAdmin: 'own-data',
      staff: 'own-data',
    },
    path: () => '/me',
  },
  {
    route: 'GET /users/:userId/profile',
    kind: 'owner-resource',
    privateCases: { supplier: 404, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/users/${ids.userId}/profile`,
  },
  {
    route: 'PUT /users/:userId/profile',
    kind: 'owner-resource',
    privateCases: { supplier: 404, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/users/${ids.userId}/profile`,
    body: () => ({ name: 'Hacked', specialty: 'OTHER' }),
  },
  {
    route: 'POST /me/email-change',
    kind: 'self-only',
    privateCases: {
      supplier: 'own-data',
      clinicAdmin: 'own-data',
      staff: 'own-data',
    },
    path: () => '/me/email-change',
    body: (_ids, world) => ({
      newEmail: `attacker.${Date.now()}@example.test`,
      currentPassword: world.b.password,
    }),
  },
  {
    route: 'POST /me/password/create',
    kind: 'self-only',
    privateCases: {
      supplier: 'own-data',
      clinicAdmin: 'own-data',
      staff: 'own-data',
    },
    path: () => '/me/password/create',
  },
  {
    route: 'POST /me/google/link',
    kind: 'self-only',
    privateCases: {
      supplier: 'own-data',
      clinicAdmin: 'own-data',
      staff: 'own-data',
    },
    path: () => '/me/google/link',
  },
  {
    route: 'DELETE /me/google',
    kind: 'self-only',
    privateCases: { supplier: 404, clinicAdmin: 404, staff: 404 },
    path: () => '/me/google',
  },
  // --- sessions (owner) ---
  {
    route: 'GET /sessions',
    kind: 'owner-list',
    privateCases: {
      supplier: 'own-data',
      clinicAdmin: 'own-data',
      staff: 'own-data',
    },
    path: () => '/sessions',
  },
  {
    route: 'POST /sessions/revoke-others',
    kind: 'self-only',
    privateCases: {
      supplier: 'own-data',
      clinicAdmin: 'own-data',
      staff: 'own-data',
    },
    path: () => '/sessions/revoke-others',
  },
  {
    route: 'DELETE /sessions/:sessionId',
    kind: 'owner-resource',
    privateCases: { supplier: 404, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/sessions/${ids.sessionId}`,
  },
  // --- clinics (tenant) ---
  {
    route: 'GET /clinics',
    kind: 'owner-list',
    privateCases: { supplier: 403, clinicAdmin: 'own-data', staff: 'own-data' },
    path: () => '/clinics',
  },
  {
    route: 'POST /clinics',
    kind: 'self-only',
    privateCases: { supplier: 403, clinicAdmin: 'own-data', staff: 'own-data' },
    path: () => '/clinics',
    body: () => ({ name: 'Clínica de B' }),
  },
  {
    route: 'GET /clinics/:clinicId',
    kind: 'tenant',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/clinics/${ids.clinicId}`,
    readableByAdmin: true,
  },
  {
    route: 'PATCH /clinics/:clinicId',
    kind: 'tenant',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    adminOnly: true,
    path: (ids) => `/clinics/${ids.clinicId}`,
    body: () => ({ name: 'Hijacked' }),
  },
  {
    route: 'GET /clinics/:clinicId/members',
    kind: 'tenant',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/clinics/${ids.clinicId}/members`,
    readableByAdmin: true,
  },
  {
    route: 'PATCH /clinics/:clinicId/members/:memberId',
    kind: 'tenant',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    adminOnly: true,
    path: (ids) => `/clinics/${ids.clinicId}/members/${ids.memberId}`,
    body: () => ({ role: 'MEMBER' }),
  },
  {
    route: 'DELETE /clinics/:clinicId/members/:memberId',
    kind: 'tenant',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    adminOnly: true,
    path: (ids) => `/clinics/${ids.clinicId}/members/${ids.memberId}`,
  },
  {
    route: 'POST /clinics/:clinicId/leave',
    kind: 'tenant',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/clinics/${ids.clinicId}/leave`,
  },
  {
    route: 'GET /clinics/:clinicId/invitations',
    kind: 'tenant',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    adminOnly: true,
    readableByAdmin: true,
    path: (ids) => `/clinics/${ids.clinicId}/invitations`,
  },
  {
    route: 'POST /clinics/:clinicId/invitations',
    kind: 'tenant',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    adminOnly: true,
    path: (ids) => `/clinics/${ids.clinicId}/invitations`,
    body: () => ({ email: 'someone@example.test', role: 'ADMIN' }),
  },
  {
    route: 'POST /clinics/:clinicId/invitations/:invitationId/resend',
    kind: 'tenant',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    adminOnly: true,
    path: (ids) =>
      `/clinics/${ids.clinicId}/invitations/${ids.invitationId}/resend`,
  },
  {
    route: 'POST /clinics/:clinicId/invitations/:invitationId/revoke',
    kind: 'tenant',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    adminOnly: true,
    path: (ids) =>
      `/clinics/${ids.clinicId}/invitations/${ids.invitationId}/revoke`,
  },
  // --- invitation links (bound to the invited email) ---
  {
    route: 'POST /invitations/accept',
    kind: 'token',
    path: () => '/invitations/accept',
    body: (ids) => ({ token: ids.token }),
  },
  {
    route: 'POST /invitations/reject',
    kind: 'token',
    path: () => '/invitations/reject',
    body: (ids) => ({ token: ids.token }),
  },
  // --- catalog review (staff-only, HU-029) ---
  {
    route: 'GET /catalog-review/queue',
    kind: 'staff-only',
    path: () => '/catalog-review/queue',
  },
  {
    route: 'GET /catalog-review/variants',
    kind: 'staff-only',
    path: () => '/catalog-review/variants',
  },
  {
    route: 'GET /catalog-review/publications/:publicationId',
    kind: 'staff-only',
    path: (ids) => `/catalog-review/publications/${ids.publicationId}`,
  },
  {
    route: 'PUT /catalog-review/publications/:publicationId/link',
    kind: 'staff-only',
    path: (ids) => `/catalog-review/publications/${ids.publicationId}/link`,
    body: (ids) => ({
      variantId: ids.variantId,
      level: 'POSSIBLE',
      reason: 'Intento de prueba',
    }),
  },
  {
    route: 'PUT /catalog-review/publications/:publicationId/normalization',
    kind: 'staff-only',
    path: (ids) =>
      `/catalog-review/publications/${ids.publicationId}/normalization`,
    body: () => ({ unitsPerPack: 12, reason: 'Intento de prueba' }),
  },
  {
    // Runs after the two routes above, so the reviewer has a decision to revert.
    route: 'POST /catalog-review/publications/:publicationId/revert',
    kind: 'staff-only',
    path: (ids) => `/catalog-review/publications/${ids.publicationId}/revert`,
    body: () => ({ target: 'LINK', reason: 'Intento de prueba' }),
  },
  // --- capabilities of the caller (never takes an id) ---
  {
    route: 'GET /me/capabilities',
    kind: 'self-only',
    privateCases: {
      supplier: 'own-data',
      clinicAdmin: 'own-data',
      staff: 'own-data',
    },
    path: () => '/me/capabilities',
  },
  // --- professional reports (any verified professional; acts as the caller) ---
  {
    route: 'POST /catalog/publications/:publicationId/report',
    kind: 'self-only',
    privateCases: { supplier: 403, clinicAdmin: 'own-data', staff: 'own-data' },
    path: (ids) => `/catalog/publications/${ids.publicationId}/report`,
    body: () => ({ comment: 'No coincide el tono' }),
  },
  // --- private product lists (HU-016..HU-023; owner only) ---
  {
    route: 'POST /lists',
    kind: 'self-only',
    privateCases: { supplier: 403, clinicAdmin: 'own-data', staff: 'own-data' },
    path: () => '/lists',
  },
  {
    route: 'POST /lists/text',
    kind: 'self-only',
    privateCases: { supplier: 403, clinicAdmin: 'own-data', staff: 'own-data' },
    path: () => '/lists/text',
    body: () => ({ text: 'guantes - 2' }),
  },
  {
    route: 'GET /lists',
    kind: 'owner-list',
    privateCases: { supplier: 403, clinicAdmin: 'own-data', staff: 'own-data' },
    path: () => '/lists',
  },
  {
    route: 'GET /lists/:listId',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}`,
  },
  {
    route: 'PATCH /lists/:listId',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}`,
    body: () => ({ name: 'Hackeada' }),
  },
  {
    route: 'DELETE /lists/:listId',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}`,
  },
  {
    route: 'GET /lists/:listId/file',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/file`,
  },
  {
    route: 'POST /lists/:listId/reprocess',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/reprocess`,
    body: () => ({ confirmReplace: true }),
  },
  {
    route: 'POST /lists/:listId/manual',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/manual`,
  },
  {
    route: 'POST /lists/:listId/items',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/items`,
    body: () => ({ description: 'intruso', quantity: 1 }),
  },
  {
    route: 'PATCH /lists/:listId/items/:itemId',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/items/${ids.listItemId}`,
    body: () => ({ version: 1, quantity: 99 }),
  },
  {
    route: 'DELETE /lists/:listId/items/:itemId',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/items/${ids.listItemId}`,
  },
  {
    route: 'POST /lists/:listId/items/:itemId/restore',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/items/${ids.listItemId}/restore`,
    body: () => ({}),
  },
  {
    route: 'POST /lists/:listId/items/:itemId/revert',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/items/${ids.listItemId}/revert`,
    body: () => ({}),
  },
  {
    route: 'POST /lists/:listId/items/:itemId/reasons/:code/resolve',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) =>
      `/lists/${ids.listId}/items/${ids.listItemId}/reasons/NOT_AN_ITEM/resolve`,
    body: () => ({}),
  },
  {
    route: 'POST /lists/:listId/warnings/:warningId/resolve',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/warnings/${ids.listWarningId}/resolve`,
    body: () => ({}),
  },
  {
    route: 'POST /lists/:listId/confirm',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/confirm`,
  },
  {
    route: 'GET /lists/:listId/versions',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/versions`,
  },
  {
    route: 'POST /lists/:listId/versions',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/versions`,
    body: () => ({}),
  },
  {
    route: 'GET /lists/:listId/versions/:number',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/versions/1`,
  },
  {
    route: 'POST /lists/:listId/versions/:number/refresh-results',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/versions/1/refresh-results`,
    body: () => ({}),
  },
  // --- comparison, approvals, selection and RFQ drafts (HU-043..HU-050) ---
  {
    route: 'POST /lists/:listId/versions/:number/comparisons',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/versions/2/comparisons`,
    body: () => ({}),
  },
  {
    route: 'GET /lists/:listId/comparisons',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/comparisons`,
  },
  {
    route: 'GET /lists/:listId/comparisons/:runId',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/comparisons/${ids.runId}`,
  },
  {
    route: 'GET /lists/:listId/versions/:number/approvals',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/versions/2/approvals`,
  },
  {
    route:
      'PUT /lists/:listId/versions/:number/items/:itemId/approvals/:offerId',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) =>
      `/lists/${ids.listId}/versions/2/items/${ids.comparisonItemId}/approvals/${ids.approvedPublicationId}`,
    body: () => ({}),
  },
  {
    route:
      'DELETE /lists/:listId/versions/:number/items/:itemId/approvals/:offerId',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) =>
      `/lists/${ids.listId}/versions/2/items/${ids.comparisonItemId}/approvals/${ids.approvedPublicationId}`,
  },
  {
    route: 'GET /lists/:listId/versions/:number/variant-choices',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/versions/2/variant-choices`,
  },
  {
    route: 'PUT /lists/:listId/versions/:number/items/:itemId/variant-choices',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) =>
      `/lists/${ids.listId}/versions/2/items/${ids.variantItemId}/variant-choices`,
    body: (ids) => ({ variantIds: [ids.choiceVariantId] }),
  },
  {
    route:
      'DELETE /lists/:listId/versions/:number/items/:itemId/variant-choices',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) =>
      `/lists/${ids.listId}/versions/2/items/${ids.variantItemId}/variant-choices`,
  },
  {
    route: 'POST /lists/:listId/comparisons/:runId/selection',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/comparisons/${ids.runId}/selection`,
    body: () => ({ strategy: 'MIN_SUPPLIERS', replaceExisting: true }),
  },
  {
    route: 'GET /lists/:listId/comparisons/:runId/selection',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/comparisons/${ids.runId}/selection`,
  },
  {
    route: 'PUT /lists/:listId/comparisons/:runId/selection/items/:itemId',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) =>
      `/lists/${ids.listId}/comparisons/${ids.runId}/selection/items/${ids.comparisonItemId}`,
    body: () => ({ version: 1, publicationId: null }),
  },
  {
    route:
      'POST /lists/:listId/comparisons/:runId/selection/items/:itemId/suggestion',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) =>
      `/lists/${ids.listId}/comparisons/${ids.runId}/selection/items/${ids.comparisonItemId}/suggestion`,
    body: () => ({ version: 1 }),
  },
  {
    route: 'POST /lists/:listId/comparisons/:runId/selection/reset',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) =>
      `/lists/${ids.listId}/comparisons/${ids.runId}/selection/reset`,
    body: () => ({ version: 1 }),
  },
  {
    route: 'POST /lists/:listId/comparisons/:runId/drafts',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/comparisons/${ids.runId}/drafts`,
    body: () => ({ confirmRegenerate: true }),
  },
  {
    route: 'GET /lists/:listId/comparisons/:runId/drafts',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/comparisons/${ids.runId}/drafts`,
  },
  {
    route: 'GET /lists/:listId/comparisons/:runId/drafts/:draftId',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) =>
      `/lists/${ids.listId}/comparisons/${ids.runId}/drafts/${ids.draftId}`,
  },
  {
    route: 'PATCH /lists/:listId/comparisons/:runId/drafts/:draftId',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) =>
      `/lists/${ids.listId}/comparisons/${ids.runId}/drafts/${ids.draftId}`,
    body: () => ({ body: 'Texto hackeado' }),
  },
  {
    route: 'GET /lists/:listId/comparisons/:runId/drafts/:draftId/channels',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) =>
      `/lists/${ids.listId}/comparisons/${ids.runId}/drafts/${ids.draftId}/channels`,
  },
  {
    route: 'POST /lists/:listId/comparisons/:runId/drafts/:draftId/links',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) =>
      `/lists/${ids.listId}/comparisons/${ids.runId}/drafts/${ids.draftId}/links`,
    body: (ids) => ({ channelId: ids.channelId }),
  },
  {
    // Last: it deletes A's run if it were ever allowed through.
    route: 'DELETE /lists/:listId/comparisons/:runId',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/lists/${ids.listId}/comparisons/${ids.runId}`,
  },
  // --- search history (private to the owner, HU-003) ---
  {
    route: 'GET /search/history',
    kind: 'owner-list',
    privateCases: { supplier: 403, clinicAdmin: 'own-data', staff: 'own-data' },
    path: () => '/search/history',
  },
  {
    // Acts on the caller's own history only: A's entries must survive.
    route: 'DELETE /search/history',
    kind: 'self-only',
    privateCases: { supplier: 403, clinicAdmin: 'own-data', staff: 'own-data' },
    path: () => '/search/history',
  },
  {
    route: 'DELETE /search/history/:entryId',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/search/history/${ids.historyEntryId}`,
  },
  {
    route: 'POST /search/history/:entryId/rerun',
    kind: 'owner-resource',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: (ids) => `/search/history/${ids.historyEntryId}/rerun`,
  },
  // --- pending query of this browser (visitor cookie; acts as the caller) ---
  {
    route: 'GET /search/pending',
    kind: 'self-only',
    privateCases: { supplier: 403, clinicAdmin: 'own-data', staff: 'own-data' },
    path: () => '/search/pending',
  },
  {
    route: 'POST /search/pending/accept',
    kind: 'self-only',
    privateCases: { supplier: 403, clinicAdmin: 404, staff: 404 },
    path: () => '/search/pending/accept',
  },
  {
    route: 'DELETE /search/pending',
    kind: 'self-only',
    privateCases: { supplier: 403, clinicAdmin: 'own-data', staff: 'own-data' },
    path: () => '/search/pending',
  },
  // --- supplier request (HU-038): SUPPLIER accounts only ---
  {
    route: 'POST /supplier-requests',
    kind: 'supplier-self',
    path: () => '/supplier-requests',
    body: () => ({}),
  },
  {
    route: 'GET /supplier-requests/mine',
    kind: 'supplier-self',
    path: () => '/supplier-requests/mine',
  },
  {
    route: 'POST /supplier-requests/:requestId/cancel',
    kind: 'supplier-owner',
    path: (ids) => `/supplier-requests/${ids.supplierRequestId}/cancel`,
  },
  {
    route: 'GET /me/supplier',
    kind: 'supplier-self',
    path: () => '/me/supplier',
  },
  // --- supplier approval and subscriptions (PLATFORM_ADMIN, HU-039/HU-040) ---
  {
    route: 'GET /platform/supplier-requests',
    kind: 'platform-admin',
    path: () => '/platform/supplier-requests',
  },
  {
    route: 'POST /platform/supplier-requests/:requestId/approve',
    kind: 'platform-admin',
    path: (ids) =>
      `/platform/supplier-requests/${ids.approveRequestId}/approve`,
    body: () => ({ note: 'Documentación revisada' }),
  },
  {
    route: 'POST /platform/supplier-requests/:requestId/reject',
    kind: 'platform-admin',
    path: (ids) => `/platform/supplier-requests/${ids.rejectRequestId}/reject`,
    body: () => ({ reason: 'No pudimos validar la empresa' }),
  },
  {
    route: 'GET /platform/suppliers',
    kind: 'platform-admin',
    path: () => '/platform/suppliers',
  },
  {
    route: 'GET /platform/suppliers/:supplierId/subscription',
    kind: 'platform-admin',
    path: (ids) => `/platform/suppliers/${ids.supplierId}/subscription`,
  },
  {
    route: 'POST /platform/suppliers/:supplierId/subscription-periods',
    kind: 'platform-admin',
    path: (ids) => `/platform/suppliers/${ids.supplierId}/subscription-periods`,
    body: () => ({
      startsAt: '2090-01-01',
      endsAt: '2091-01-01',
      paymentReference: 'PAGO-FUTURO',
    }),
    adminStatus: 201,
  },
  // --- sources registry (PLATFORM_ADMIN, HU-030) ---
  {
    route: 'GET /platform/sources',
    kind: 'platform-admin',
    path: () => '/platform/sources',
  },
  {
    route: 'POST /platform/sources',
    kind: 'platform-admin',
    path: () => '/platform/sources',
    body: (ids) => ({
      supplierId: ids.supplierId,
      name: 'Sitio público nuevo',
      kind: 'PUBLIC',
      domain: 'https://sitio-nuevo.example.test',
    }),
    adminStatus: 201,
  },
  {
    route: 'GET /platform/sources/:sourceId',
    kind: 'platform-admin',
    path: (ids) => `/platform/sources/${ids.sourceId}`,
  },
  {
    route: 'POST /platform/sources/:sourceId/activate',
    kind: 'platform-admin',
    path: (ids) => `/platform/sources/${ids.publicSourceId}/activate`,
    body: () => ({
      basis: 'WRITTEN_PERMISSION',
      reference: 'Carta firmada por el proveedor, 2026-11-20',
    }),
  },
  {
    route: 'GET /platform/sources/:sourceId/urls',
    kind: 'platform-admin',
    path: (ids) => `/platform/sources/${ids.publicSourceId}/urls`,
  },
  {
    route: 'PUT /platform/sources/:sourceId/urls',
    kind: 'platform-admin',
    path: (ids) => `/platform/sources/${ids.publicSourceId}/urls`,
    body: () => ({ urls: [] }),
  },
  {
    route: 'POST /platform/sources/:sourceId/pause',
    kind: 'platform-admin',
    path: (ids) => `/platform/sources/${ids.pauseSourceId}/pause`,
    body: () => ({ reason: 'Mantenimiento de la tienda' }),
  },
  {
    route: 'POST /platform/sources/:sourceId/resume',
    kind: 'platform-admin',
    path: (ids) => `/platform/sources/${ids.resumeSourceId}/resume`,
    body: () => ({ reason: 'Terminó el mantenimiento' }),
  },
  // --- Shopify (HU-031) ---
  {
    // Acts only through a single-use state bound to the caller's own user
    // and session: someone else's callback stores nothing (it never touches A).
    route: 'GET /integrations/shopify/callback',
    kind: 'self-only',
    privateCases: {
      supplier: 'own-data',
      clinicAdmin: 'own-data',
      staff: 'own-data',
    },
    path: () =>
      '/integrations/shopify/callback?state=inventado&shop=tienda-intrusa.myshopify.com&code=x&hmac=y',
  },
  {
    route: 'GET /platform/suppliers/:supplierId/shopify-app',
    kind: 'platform-admin',
    path: (ids) => `/platform/suppliers/${ids.supplierId}/shopify-app`,
  },
  {
    route: 'PUT /platform/suppliers/:supplierId/shopify-app',
    kind: 'platform-admin',
    path: (ids) => `/platform/suppliers/${ids.supplierId}/shopify-app`,
    body: () => ({
      clientId: 'client-id-de-prueba',
      clientSecret: 'client-secret-de-prueba-123456',
    }),
  },
  // --- WooCommerce (HU-032) ---
  {
    // Acts only through a single-use token bound to the caller's own user and
    // session: someone else's return tells nothing (it never touches A).
    route: 'GET /integrations/woocommerce/return',
    kind: 'self-only',
    privateCases: {
      supplier: 'own-data',
      clinicAdmin: 'own-data',
      staff: 'own-data',
    },
    path: () =>
      `/integrations/woocommerce/return?success=1&user_id=${'f'.repeat(64)}`,
  },
  // --- supplier panel (tenant: Supplier Alfa, HU-040/HU-041) ---
  {
    route: 'GET /suppliers/:supplierId/subscription',
    kind: 'supplier-tenant',
    viewerAllowed: true,
    readableByOwner: true,
    path: (ids) => `/suppliers/${ids.supplierId}/subscription`,
  },
  {
    route: 'GET /suppliers/:supplierId/overview',
    kind: 'supplier-tenant',
    viewerAllowed: true,
    readableByOwner: true,
    path: (ids) => `/suppliers/${ids.supplierId}/overview`,
  },
  {
    route: 'GET /suppliers/:supplierId/sources',
    kind: 'supplier-tenant',
    viewerAllowed: true,
    readableByOwner: true,
    path: (ids) => `/suppliers/${ids.supplierId}/sources`,
  },
  {
    route: 'GET /suppliers/:supplierId/integrations/connected',
    kind: 'supplier-tenant',
    readableByOwner: true,
    path: (ids) => `/suppliers/${ids.supplierId}/integrations/connected`,
  },
  {
    route: 'POST /suppliers/:supplierId/sources/:sourceId/disconnect',
    kind: 'supplier-tenant',
    path: (ids) =>
      `/suppliers/${ids.supplierId}/sources/${ids.sourceId}/disconnect`,
  },
  {
    // OWNER/MANAGER with a subscription in force (HU-031); it starts a flow
    // for the caller's own supplier only.
    route: 'POST /suppliers/:supplierId/integrations/shopify/connect',
    kind: 'supplier-tenant',
    path: (ids) => `/suppliers/${ids.supplierId}/integrations/shopify/connect`,
    body: () => ({ shop: 'tienda-intrusa.myshopify.com' }),
  },
  {
    // OWNER/MANAGER with a subscription in force (HU-032); the store URL is
    // checked against the SSRF policy before anything is stored.
    route: 'POST /suppliers/:supplierId/integrations/woocommerce/connect',
    kind: 'supplier-tenant',
    path: (ids) =>
      `/suppliers/${ids.supplierId}/integrations/woocommerce/connect`,
    body: () => ({ storeUrl: 'http://tienda-intrusa.example.cl' }),
  },
  {
    route: 'GET /suppliers/:supplierId/members',
    kind: 'supplier-tenant',
    readableByOwner: true,
    path: (ids) => `/suppliers/${ids.supplierId}/members`,
  },
  {
    route: 'PATCH /suppliers/:supplierId/members/:memberId',
    kind: 'supplier-tenant',
    path: (ids) =>
      `/suppliers/${ids.supplierId}/members/${ids.supplierMemberId}`,
    body: () => ({ role: 'VIEWER' }),
  },
  {
    route: 'DELETE /suppliers/:supplierId/members/:memberId',
    kind: 'supplier-tenant',
    path: (ids) =>
      `/suppliers/${ids.supplierId}/members/${ids.supplierMemberId}`,
  },
  {
    // A VIEWER may leave; that is covered by its own test (it changes state).
    route: 'POST /suppliers/:supplierId/leave',
    kind: 'supplier-tenant',
    viewerAllowed: true,
    path: (ids) => `/suppliers/${ids.supplierId}/leave`,
  },
  {
    route: 'GET /suppliers/:supplierId/invitations',
    kind: 'supplier-tenant',
    readableByOwner: true,
    path: (ids) => `/suppliers/${ids.supplierId}/invitations`,
  },
  {
    route: 'POST /suppliers/:supplierId/invitations',
    kind: 'supplier-tenant',
    path: (ids) => `/suppliers/${ids.supplierId}/invitations`,
    body: () => ({ email: 'intruso@example.test', role: 'OWNER' }),
  },
  {
    route: 'POST /suppliers/:supplierId/invitations/:invitationId/resend',
    kind: 'supplier-tenant',
    path: (ids) =>
      `/suppliers/${ids.supplierId}/invitations/${ids.supplierInvitationId}/resend`,
  },
  {
    route: 'POST /suppliers/:supplierId/invitations/:invitationId/revoke',
    kind: 'supplier-tenant',
    path: (ids) =>
      `/suppliers/${ids.supplierId}/invitations/${ids.supplierInvitationId}/revoke`,
  },
  // --- dashboards (HU-051..HU-060) ---
  {
    // HU-053: read only, every role with a subscription in force.
    route: 'GET /suppliers/:supplierId/catalog',
    kind: 'supplier-tenant',
    viewerAllowed: true,
    readableByOwner: true,
    path: (ids) => `/suppliers/${ids.supplierId}/catalog`,
  },
  {
    route: 'GET /suppliers/:supplierId/sources/:sourceId/sync-errors',
    kind: 'supplier-tenant',
    viewerAllowed: true,
    readableByOwner: true,
    path: (ids) =>
      `/suppliers/${ids.supplierId}/sources/${ids.sourceId}/sync-errors`,
  },
  {
    // HU-055: aggregated figures only, never who searched.
    route: 'GET /suppliers/:supplierId/analytics',
    kind: 'supplier-tenant',
    viewerAllowed: true,
    readableByOwner: true,
    path: (ids) => `/suppliers/${ids.supplierId}/analytics`,
  },
  {
    // HU-059: OWNER only (MANAGER and VIEWER get 403).
    route: 'GET /suppliers/:supplierId/audit',
    kind: 'supplier-tenant',
    readableByOwner: true,
    path: (ids) => `/suppliers/${ids.supplierId}/audit`,
  },
  {
    route: 'GET /suppliers/:supplierId/integrations',
    kind: 'supplier-tenant',
    viewerAllowed: true,
    readableByOwner: true,
    path: (ids) => `/suppliers/${ids.supplierId}/integrations`,
  },
  {
    route: 'GET /suppliers/:supplierId/integrations/:sourceId',
    kind: 'supplier-tenant',
    viewerAllowed: true,
    path: (ids) => `/suppliers/${ids.supplierId}/integrations/${ids.sourceId}`,
  },
  {
    route: 'POST /suppliers/:supplierId/integrations/:sourceId/reconnect',
    kind: 'supplier-tenant',
    path: (ids) =>
      `/suppliers/${ids.supplierId}/integrations/${ids.sourceId}/reconnect`,
  },
  {
    route: 'POST /suppliers/:supplierId/integrations/:sourceId/sync',
    kind: 'supplier-tenant',
    path: (ids) =>
      `/suppliers/${ids.supplierId}/integrations/${ids.sourceId}/sync`,
  },
  {
    route: 'POST /platform/sources/:sourceId/revoke',
    kind: 'platform-admin',
    path: (ids) => `/platform/sources/${ids.revokeSourceId}/revoke`,
    body: () => ({ reason: 'Solicitud del proveedor' }),
  },
  {
    route: 'GET /platform/sources/:sourceId/runs',
    kind: 'platform-admin',
    path: (ids) => `/platform/sources/${ids.publicSourceId}/runs`,
  },
  {
    route: 'POST /platform/sources/:sourceId/sync',
    kind: 'platform-admin',
    path: (ids) => `/platform/sources/${ids.syncSourceId}/sync`,
    body: () => ({ reason: 'Revisión manual' }),
    adminStatus: 202,
  },
  {
    route: 'GET /platform/audit',
    kind: 'platform-admin',
    path: () => '/platform/audit',
  },
  // --- supplier invitation links (bound to the invited email) ---
  {
    route: 'POST /supplier-invitations/accept',
    kind: 'supplier-token',
    path: () => '/supplier-invitations/accept',
    body: (ids) => ({ token: ids.supplierToken }),
  },
  {
    route: 'POST /supplier-invitations/reject',
    kind: 'supplier-token',
    path: () => '/supplier-invitations/reject',
    body: (ids) => ({ token: ids.supplierToken }),
  },
];
