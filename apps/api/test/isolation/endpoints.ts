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
    path: () => '/me',
  },
  {
    route: 'GET /users/:userId/profile',
    kind: 'owner-resource',
    path: (ids) => `/users/${ids.userId}/profile`,
  },
  {
    route: 'PUT /users/:userId/profile',
    kind: 'owner-resource',
    path: (ids) => `/users/${ids.userId}/profile`,
    body: () => ({ name: 'Hacked', specialty: 'OTHER' }),
  },
  {
    route: 'POST /me/email-change',
    kind: 'self-only',
    path: () => '/me/email-change',
    body: (_ids, world) => ({
      newEmail: `attacker.${Date.now()}@example.test`,
      currentPassword: world.b.password,
    }),
  },
  {
    route: 'POST /me/password/create',
    kind: 'self-only',
    path: () => '/me/password/create',
  },
  {
    route: 'POST /me/google/link',
    kind: 'self-only',
    path: () => '/me/google/link',
  },
  {
    route: 'DELETE /me/google',
    kind: 'self-only',
    path: () => '/me/google',
  },
  // --- sessions (owner) ---
  {
    route: 'GET /sessions',
    kind: 'owner-list',
    path: () => '/sessions',
  },
  {
    route: 'POST /sessions/revoke-others',
    kind: 'self-only',
    path: () => '/sessions/revoke-others',
  },
  {
    route: 'DELETE /sessions/:sessionId',
    kind: 'owner-resource',
    path: (ids) => `/sessions/${ids.sessionId}`,
  },
  // --- clinics (tenant) ---
  {
    route: 'GET /clinics',
    kind: 'owner-list',
    path: () => '/clinics',
  },
  {
    route: 'POST /clinics',
    kind: 'self-only',
    path: () => '/clinics',
    body: () => ({ name: 'Clínica de B' }),
  },
  {
    route: 'GET /clinics/:clinicId',
    kind: 'tenant',
    path: (ids) => `/clinics/${ids.clinicId}`,
    readableByAdmin: true,
  },
  {
    route: 'PATCH /clinics/:clinicId',
    kind: 'tenant',
    adminOnly: true,
    path: (ids) => `/clinics/${ids.clinicId}`,
    body: () => ({ name: 'Hijacked' }),
  },
  {
    route: 'GET /clinics/:clinicId/members',
    kind: 'tenant',
    path: (ids) => `/clinics/${ids.clinicId}/members`,
    readableByAdmin: true,
  },
  {
    route: 'PATCH /clinics/:clinicId/members/:memberId',
    kind: 'tenant',
    adminOnly: true,
    path: (ids) => `/clinics/${ids.clinicId}/members/${ids.memberId}`,
    body: () => ({ role: 'MEMBER' }),
  },
  {
    route: 'DELETE /clinics/:clinicId/members/:memberId',
    kind: 'tenant',
    adminOnly: true,
    path: (ids) => `/clinics/${ids.clinicId}/members/${ids.memberId}`,
  },
  {
    route: 'POST /clinics/:clinicId/leave',
    kind: 'tenant',
    path: (ids) => `/clinics/${ids.clinicId}/leave`,
  },
  {
    route: 'GET /clinics/:clinicId/invitations',
    kind: 'tenant',
    adminOnly: true,
    readableByAdmin: true,
    path: (ids) => `/clinics/${ids.clinicId}/invitations`,
  },
  {
    route: 'POST /clinics/:clinicId/invitations',
    kind: 'tenant',
    adminOnly: true,
    path: (ids) => `/clinics/${ids.clinicId}/invitations`,
    body: () => ({ email: 'someone@example.test', role: 'ADMIN' }),
  },
  {
    route: 'POST /clinics/:clinicId/invitations/:invitationId/resend',
    kind: 'tenant',
    adminOnly: true,
    path: (ids) =>
      `/clinics/${ids.clinicId}/invitations/${ids.invitationId}/resend`,
  },
  {
    route: 'POST /clinics/:clinicId/invitations/:invitationId/revoke',
    kind: 'tenant',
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
    path: () => '/me/capabilities',
  },
  // --- professional reports (any verified professional; acts as the caller) ---
  {
    route: 'POST /catalog/publications/:publicationId/report',
    kind: 'self-only',
    path: (ids) => `/catalog/publications/${ids.publicationId}/report`,
    body: () => ({ comment: 'No coincide el tono' }),
  },
  // --- search history (private to the owner, HU-003) ---
  {
    route: 'GET /search/history',
    kind: 'owner-list',
    path: () => '/search/history',
  },
  {
    // Acts on the caller's own history only: A's entries must survive.
    route: 'DELETE /search/history',
    kind: 'self-only',
    path: () => '/search/history',
  },
  {
    route: 'DELETE /search/history/:entryId',
    kind: 'owner-resource',
    path: (ids) => `/search/history/${ids.historyEntryId}`,
  },
  {
    route: 'POST /search/history/:entryId/rerun',
    kind: 'owner-resource',
    path: (ids) => `/search/history/${ids.historyEntryId}/rerun`,
  },
  // --- pending query of this browser (visitor cookie; acts as the caller) ---
  {
    route: 'GET /search/pending',
    kind: 'self-only',
    path: () => '/search/pending',
  },
  {
    route: 'POST /search/pending/accept',
    kind: 'self-only',
    path: () => '/search/pending/accept',
  },
  {
    route: 'DELETE /search/pending',
    kind: 'self-only',
    path: () => '/search/pending',
  },
];
