import { apiRequest, type RequestOptions } from './client';
import type {
  AccountType,
  Capabilities,
  Clinic,
  ClinicRole,
  Invitation,
  InvitationLookup,
  HistoryPage,
  Member,
  MyClinic,
  MySupplier,
  NormalizationCorrectionInput,
  PendingSearch,
  Profile,
  PublicationReviewDetail,
  QueuePage,
  SearchFilters,
  SearchQuota,
  SearchResponse,
  SessionSummary,
  SpecialtyOption,
  SupplierInvitationLookup,
  SupplierRequest,
  SupplierRequestInput,
  SupplierRole,
  VariantOption,
} from './types';

type Opts = Pick<RequestOptions, 'signal'>;

const post = <T>(path: string, body?: unknown, opts: Opts = {}) =>
  apiRequest<T>(path, { method: 'POST', body: body ?? {}, ...opts });

/** One typed function per API endpoint used by the web app. */
export const api = {
  // Registration, verification and recovery (HU-007, HU-010)
  specialties: (opts?: Opts) =>
    apiRequest<{ specialties: SpecialtyOption[] }>('/specialties', opts),
  providers: (opts?: Opts) =>
    apiRequest<{ google: boolean }>('/auth/providers', opts),
  register: (input: {
    name: string;
    email: string;
    accountType: AccountType;
    /** Only for PROFESSIONAL accounts; a SUPPLIER must not send one. */
    specialty?: string;
    password: string;
  }) => post<{ message: string }>('/auth/register', input),
  verifyEmail: (token: string) =>
    post<{ status: string }>('/auth/verify-email', { token }),
  resendVerification: (email: string) =>
    post<{ message: string }>('/auth/resend-verification', { email }),
  forgotPassword: (email: string) =>
    post<{ message: string }>('/auth/forgot-password', { email }),
  resetPassword: (token: string, newPassword: string) =>
    post<{ status: string }>('/auth/reset-password', { token, newPassword }),

  // Sessions (HU-009)
  login: (email: string, password: string) =>
    post<{ user: Profile }>('/auth/login', { email, password }),
  logout: () => post<{ status: string }>('/auth/logout'),
  sessions: (opts?: Opts) =>
    apiRequest<{ sessions: SessionSummary[] }>('/sessions', opts),
  revokeSession: (sessionId: string) =>
    apiRequest<void>(`/sessions/${sessionId}`, { method: 'DELETE' }),
  revokeOtherSessions: () =>
    post<{ revoked: number }>('/sessions/revoke-others'),

  // Google (HU-008, HU-011)
  startGoogleSignIn: (urls: {
    callbackURL: string;
    newUserCallbackURL: string;
    errorCallbackURL: string;
  }) =>
    post<{ url?: string }>('/auth/oauth/sign-in/social', {
      provider: 'google',
      ...urls,
    }),
  startGoogleLink: () => post<{ url: string }>('/me/google/link'),
  unlinkGoogle: () => apiRequest<void>('/me/google', { method: 'DELETE' }),

  // Profile (HU-011)
  me: (opts?: Opts) => apiRequest<{ user: Profile }>('/me', opts),
  updateProfile: (
    userId: string,
    input: { name?: string; specialty?: string; accountType?: AccountType },
  ) =>
    apiRequest<{ user: Profile }>(`/users/${userId}/profile`, {
      method: 'PUT',
      body: input,
    }),
  requestEmailChange: (input: { newEmail: string; currentPassword?: string }) =>
    post<{ message: string }>('/me/email-change', input),
  confirmEmailChange: (token: string) =>
    post<{ status: string }>('/email-change/confirm', { token }),
  createPassword: () => post<{ message: string }>('/me/password/create'),

  // Clinics, members and invitations (HU-012..HU-015)
  clinics: (opts?: Opts) =>
    apiRequest<{ clinics: MyClinic[] }>('/clinics', opts),
  createClinic: (input: { name: string; rut?: string | null }) =>
    post<{ clinic: MyClinic }>('/clinics', input),
  updateClinic: (
    clinicId: string,
    input: { name?: string; rut?: string | null },
  ) =>
    apiRequest<{ clinic: Clinic }>(`/clinics/${clinicId}`, {
      method: 'PATCH',
      body: input,
    }),
  clinic: (clinicId: string, opts?: Opts) =>
    apiRequest<{ clinic: Clinic & { role: ClinicRole } }>(
      `/clinics/${clinicId}`,
      opts,
    ),
  members: (clinicId: string, opts?: Opts) =>
    apiRequest<{ members: Member[] }>(`/clinics/${clinicId}/members`, opts),
  changeMemberRole: (clinicId: string, memberId: string, role: ClinicRole) =>
    apiRequest<{ member: Member }>(`/clinics/${clinicId}/members/${memberId}`, {
      method: 'PATCH',
      body: { role },
    }),
  removeMember: (clinicId: string, memberId: string) =>
    apiRequest<void>(`/clinics/${clinicId}/members/${memberId}`, {
      method: 'DELETE',
    }),
  leaveClinic: (clinicId: string) => post<void>(`/clinics/${clinicId}/leave`),
  invitations: (clinicId: string, opts?: Opts) =>
    apiRequest<{ invitations: Invitation[] }>(
      `/clinics/${clinicId}/invitations`,
      opts,
    ),
  invite: (clinicId: string, input: { email: string; role: ClinicRole }) =>
    post<{ invitation: Invitation }>(`/clinics/${clinicId}/invitations`, input),
  resendInvitation: (clinicId: string, invitationId: string) =>
    post<{ invitation: Invitation }>(
      `/clinics/${clinicId}/invitations/${invitationId}/resend`,
    ),
  revokeInvitation: (clinicId: string, invitationId: string) =>
    post<void>(`/clinics/${clinicId}/invitations/${invitationId}/revoke`),
  lookupInvitation: (token: string) =>
    post<InvitationLookup>('/invitations/lookup', { token }),
  acceptInvitation: (token: string) =>
    post<{ clinicId: string; role: ClinicRole }>('/invitations/accept', {
      token,
    }),
  rejectInvitation: (token: string) =>
    post<void>('/invitations/reject', { token }),

  // Supplier request, panel and invitations (HU-038..HU-041)
  submitSupplierRequest: (input: SupplierRequestInput) =>
    post<{ request: SupplierRequest }>('/supplier-requests', input),
  mySupplierRequest: (opts?: Opts) =>
    apiRequest<{ request: SupplierRequest | null }>(
      '/supplier-requests/mine',
      opts,
    ),
  cancelSupplierRequest: (requestId: string) =>
    post<{ request: SupplierRequest }>(
      `/supplier-requests/${requestId}/cancel`,
    ),
  mySupplier: (opts?: Opts) =>
    apiRequest<{ supplier: MySupplier | null }>('/me/supplier', opts),
  lookupSupplierInvitation: (token: string) =>
    post<SupplierInvitationLookup>('/supplier-invitations/lookup', { token }),
  acceptSupplierInvitation: (token: string) =>
    post<{ supplierId: string; role: SupplierRole }>(
      '/supplier-invitations/accept',
      { token },
    ),
  rejectSupplierInvitation: (token: string) =>
    post<void>('/supplier-invitations/reject', { token }),

  // Catalog review (HU-029). Staff only; everyone else gets a 404.
  capabilities: (opts?: Opts) =>
    apiRequest<Capabilities>('/me/capabilities', opts),
  reviewQueue: (
    input: { limit?: number; cursor?: string | null },
    opts?: Opts,
  ) => {
    const query = new URLSearchParams();
    if (input.limit !== undefined) query.set('limit', String(input.limit));
    if (input.cursor) query.set('cursor', input.cursor);
    const suffix = query.size > 0 ? `?${query.toString()}` : '';
    return apiRequest<QueuePage>(`/catalog-review/queue${suffix}`, opts);
  },
  reviewVariants: (search: string, opts?: Opts) => {
    const query = search.trim()
      ? `?search=${encodeURIComponent(search.trim())}`
      : '';
    return apiRequest<{ variants: VariantOption[] }>(
      `/catalog-review/variants${query}`,
      opts,
    );
  },
  reviewPublication: (publicationId: string, opts?: Opts) =>
    apiRequest<PublicationReviewDetail>(
      `/catalog-review/publications/${publicationId}`,
      opts,
    ),
  setPublicationLink: (
    publicationId: string,
    input:
      | { variantId: string; level: 'EXACT' | 'POSSIBLE'; reason: string }
      | { variantId: null; reason: string },
  ) =>
    apiRequest<PublicationReviewDetail>(
      `/catalog-review/publications/${publicationId}/link`,
      { method: 'PUT', body: input },
    ),
  correctNormalization: (
    publicationId: string,
    input: NormalizationCorrectionInput,
  ) =>
    apiRequest<PublicationReviewDetail>(
      `/catalog-review/publications/${publicationId}/normalization`,
      { method: 'PUT', body: input },
    ),
  revertDecision: (
    publicationId: string,
    input: { target: 'LINK' | 'NORMALIZATION'; reason: string },
  ) =>
    post<PublicationReviewDetail>(
      `/catalog-review/publications/${publicationId}/revert`,
      input,
    ),

  // Professional report of an incorrect match (HU-029)
  reportMatch: (publicationId: string, input: { comment?: string }) =>
    post<{ reported: boolean }>(
      `/catalog/publications/${publicationId}/report`,
      input,
    ),

  // Search (HU-001..HU-006). The text travels in the POST body, never in a URL
  // of the API.
  search: (
    input: { query: string; filters?: SearchFilters; page?: number },
    opts?: Opts,
  ) => post<SearchResponse>('/search', input, opts),
  searchQuota: (opts?: Opts) =>
    apiRequest<{ quota: SearchQuota | null }>('/search/quota', opts),
  pendingSearch: (opts?: Opts) =>
    apiRequest<{ pending: PendingSearch | null }>('/search/pending', opts),
  acceptPendingSearch: () => post<SearchResponse>('/search/pending/accept'),
  dismissPendingSearch: () =>
    apiRequest<void>('/search/pending', { method: 'DELETE' }),
  searchHistory: (page: number, opts?: Opts) =>
    apiRequest<HistoryPage>(`/search/history?page=${page}`, opts),
  rerunSearch: (entryId: string) =>
    post<SearchResponse>(`/search/history/${entryId}/rerun`),
  deleteHistoryEntry: (entryId: string) =>
    apiRequest<void>(`/search/history/${entryId}`, { method: 'DELETE' }),
  deleteHistory: () =>
    apiRequest<void>('/search/history', { method: 'DELETE' }),
};
