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
];
