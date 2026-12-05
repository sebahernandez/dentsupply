import { apiRequest, type RequestOptions } from './client';
import type {
  AccountType,
  AuditPage,
  AuditQuery,
  CatalogPage,
  CatalogQuery,
  IntegrationDetail,
  SourceRun,
  SupplierAnalytics,
  SyncErrors,
  SyncNowResult,
  ComparisonHistoryEntry,
  ComparisonRun,
  ComparisonSelection,
  ComparisonStrategy,
  DraftChannels,
  DraftLink,
  OfferApproval,
  RfqDraft,
  VariantChoiceItem,
  ConnectStarted,
  DisconnectResult,
  PermissionBasis,
  RegisterSourceInput,
  ShopifyAppStatus,
  StaffSource,
  StaffSourceDetail,
  StaffSupplier,
  StaffSupplierRequest,
  SubscriptionHistory,
  SubscriptionPeriod,
  SubscriptionSummary,
  SupplierInvitation,
  SupplierMember,
  SupplierOverview,
  SupplierSource,
  SupplierRequestStatus,
  Capabilities,
  Clinic,
  ClinicRole,
  Invitation,
  InvitationLookup,
  HistoryPage,
  ItemFieldPatch,
  ListDetail,
  ListItemView,
  ListVersionEntry,
  ListVersionView,
  ListSummaryView,
  MyListRow,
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

/** Builds `?a=1&b=2` from the defined values only. */
export function queryString(
  values: Record<string, string | number | undefined>,
) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  return query.size > 0 ? `?${query.toString()}` : '';
}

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

  // Private product lists (HU-016..HU-023). Only PROFESSIONAL accounts; a list
  // of someone else answers 404 like one that does not exist.
  uploadListFile: (file: File, name?: string) => {
    const body = new FormData();
    if (name) body.append('name', name);
    body.append('file', file);
    return post<{ list: ListSummaryView }>('/lists', body);
  },
  uploadListText: (text: string, name?: string) =>
    post<{ list: ListSummaryView }>('/lists/text', {
      text,
      ...(name ? { name } : {}),
    }),
  myLists: (opts?: Opts) => apiRequest<{ lists: MyListRow[] }>('/lists', opts),
  list: (listId: string, opts?: Opts) =>
    apiRequest<ListDetail>(`/lists/${listId}`, opts),
  renameList: (listId: string, name: string) =>
    apiRequest<{ name: string }>(`/lists/${listId}`, {
      method: 'PATCH',
      body: { name },
    }),
  deleteList: (listId: string) =>
    apiRequest<void>(`/lists/${listId}`, { method: 'DELETE' }),
  listFileLink: (listId: string) =>
    apiRequest<{ url: string; expiresAt: string }>(`/lists/${listId}/file`),
  reprocessList: (listId: string, confirmReplace?: boolean) =>
    post<ListDetail>(
      `/lists/${listId}/reprocess`,
      confirmReplace ? { confirmReplace: true } : {},
    ),
  continueListManually: (listId: string) =>
    post<ListDetail>(`/lists/${listId}/manual`),
  addListItem: (listId: string, input: ItemFieldPatch) =>
    post<{ item: ListItemView }>(`/lists/${listId}/items`, input),
  updateListItem: (
    listId: string,
    itemId: string,
    input: ItemFieldPatch & { version: number },
  ) =>
    apiRequest<{ item: ListItemView }>(`/lists/${listId}/items/${itemId}`, {
      method: 'PATCH',
      body: input,
    }),
  deleteListItem: (listId: string, itemId: string, version: number) =>
    apiRequest<{ item: ListItemView }>(
      `/lists/${listId}/items/${itemId}?version=${version}`,
      { method: 'DELETE' },
    ),
  restoreListItem: (listId: string, itemId: string, version: number) =>
    post<{ item: ListItemView }>(`/lists/${listId}/items/${itemId}/restore`, {
      version,
    }),
  revertListItem: (listId: string, itemId: string, version: number) =>
    post<{ item: ListItemView }>(`/lists/${listId}/items/${itemId}/revert`, {
      version,
    }),
  confirmListReason: (
    listId: string,
    itemId: string,
    code: string,
    version: number,
  ) =>
    post<{ item: ListItemView }>(
      `/lists/${listId}/items/${itemId}/reasons/${code}/resolve`,
      { version },
    ),
  resolveListWarning: (listId: string, warningId: string) =>
    post<{ resolved: boolean }>(
      `/lists/${listId}/warnings/${warningId}/resolve`,
    ),
  confirmList: (listId: string) =>
    post<{ version: ListVersionView }>(`/lists/${listId}/confirm`),
  listVersions: (listId: string, opts?: Opts) =>
    apiRequest<{ versions: ListVersionEntry[] }>(
      `/lists/${listId}/versions`,
      opts,
    ),
  newListVersion: (listId: string) =>
    post<{ created: boolean } & ListDetail>(`/lists/${listId}/versions`),
  listVersion: (listId: string, number: number, opts?: Opts) =>
    apiRequest<{ version: ListVersionView }>(
      `/lists/${listId}/versions/${number}`,
      opts,
    ),
  refreshListResults: (listId: string, number: number) =>
    post<{ version: ListVersionView }>(
      `/lists/${listId}/versions/${number}/refresh-results`,
    ),

  // Dual comparison, approvals, selection and RFQ drafts (HU-043..HU-050).
  // Nothing here sends anything to a supplier: links are opened by the user.
  compareVersion: (listId: string, number: number) =>
    post<{ run: ComparisonRun }>(
      `/lists/${listId}/versions/${number}/comparisons`,
    ),
  comparisonHistory: (listId: string, opts?: Opts) =>
    apiRequest<{ comparisons: ComparisonHistoryEntry[] }>(
      `/lists/${listId}/comparisons`,
      opts,
    ),
  comparisonRun: (listId: string, runId: string, opts?: Opts) =>
    apiRequest<{ run: ComparisonRun }>(
      `/lists/${listId}/comparisons/${runId}`,
      opts,
    ),
  deleteComparisonRun: (listId: string, runId: string) =>
    apiRequest<void>(`/lists/${listId}/comparisons/${runId}`, {
      method: 'DELETE',
    }),
  variantChoices: (listId: string, number: number, opts?: Opts) =>
    apiRequest<{ items: VariantChoiceItem[] }>(
      `/lists/${listId}/versions/${number}/variant-choices`,
      opts,
    ),
  chooseVariants: (
    listId: string,
    number: number,
    itemId: string,
    variantIds: string[],
  ) =>
    apiRequest<unknown>(
      `/lists/${listId}/versions/${number}/items/${itemId}/variant-choices`,
      { method: 'PUT', body: { variantIds } },
    ),
  clearVariantChoices: (listId: string, number: number, itemId: string) =>
    apiRequest<void>(
      `/lists/${listId}/versions/${number}/items/${itemId}/variant-choices`,
      { method: 'DELETE' },
    ),
  offerApprovals: (listId: string, number: number, opts?: Opts) =>
    apiRequest<{ approvals: OfferApproval[] }>(
      `/lists/${listId}/versions/${number}/approvals`,
      opts,
    ),
  approveOffer: (
    listId: string,
    number: number,
    itemId: string,
    publicationId: string,
    confirmNotEquivalent: boolean,
  ) =>
    apiRequest<{ approval: OfferApproval }>(
      `/lists/${listId}/versions/${number}/items/${itemId}/approvals/${publicationId}`,
      {
        method: 'PUT',
        body: confirmNotEquivalent ? { confirmNotEquivalent: true } : {},
      },
    ),
  revokeApproval: (
    listId: string,
    number: number,
    itemId: string,
    publicationId: string,
  ) =>
    apiRequest<void>(
      `/lists/${listId}/versions/${number}/items/${itemId}/approvals/${publicationId}`,
      { method: 'DELETE' },
    ),
  startSelection: (
    listId: string,
    runId: string,
    strategy: ComparisonStrategy,
    replaceExisting?: boolean,
  ) =>
    post<{ selection: ComparisonSelection }>(
      `/lists/${listId}/comparisons/${runId}/selection`,
      replaceExisting ? { strategy, replaceExisting: true } : { strategy },
    ),
  comparisonSelection: (listId: string, runId: string, opts?: Opts) =>
    apiRequest<{ selection: ComparisonSelection }>(
      `/lists/${listId}/comparisons/${runId}/selection`,
      opts,
    ),
  setSelectionItem: (
    listId: string,
    runId: string,
    itemId: string,
    publicationId: string | null,
    version: number,
  ) =>
    apiRequest<{ selection: ComparisonSelection }>(
      `/lists/${listId}/comparisons/${runId}/selection/items/${itemId}`,
      { method: 'PUT', body: { version, publicationId } },
    ),
  revertSelectionItem: (
    listId: string,
    runId: string,
    itemId: string,
    version: number,
  ) =>
    post<{ selection: ComparisonSelection }>(
      `/lists/${listId}/comparisons/${runId}/selection/items/${itemId}/suggestion`,
      { version },
    ),
  resetSelection: (listId: string, runId: string, version: number) =>
    post<{ selection: ComparisonSelection }>(
      `/lists/${listId}/comparisons/${runId}/selection/reset`,
      { version },
    ),
  generateDrafts: (
    listId: string,
    runId: string,
    confirmRegenerate?: boolean,
  ) =>
    post<{ drafts: RfqDraft[] }>(
      `/lists/${listId}/comparisons/${runId}/drafts`,
      confirmRegenerate ? { confirmRegenerate: true } : {},
    ),
  rfqDrafts: (listId: string, runId: string, opts?: Opts) =>
    apiRequest<{ drafts: RfqDraft[] }>(
      `/lists/${listId}/comparisons/${runId}/drafts`,
      opts,
    ),
  updateRfqDraft: (
    listId: string,
    runId: string,
    draftId: string,
    input: { subject?: string; body?: string },
  ) =>
    apiRequest<{ draft: RfqDraft }>(
      `/lists/${listId}/comparisons/${runId}/drafts/${draftId}`,
      { method: 'PATCH', body: input },
    ),
  draftChannels: (
    listId: string,
    runId: string,
    draftId: string,
    opts?: Opts,
  ) =>
    apiRequest<DraftChannels>(
      `/lists/${listId}/comparisons/${runId}/drafts/${draftId}/channels`,
      opts,
    ),
  openDraftChannel: (
    listId: string,
    runId: string,
    draftId: string,
    channelId: string,
    withoutText?: boolean,
  ) =>
    post<DraftLink>(
      `/lists/${listId}/comparisons/${runId}/drafts/${draftId}/links`,
      withoutText ? { channelId, withoutText: true } : { channelId },
    ),

  // Supplier panel (HU-040, HU-041)
  supplierOverview: (supplierId: string, opts?: Opts) =>
    apiRequest<SupplierOverview>(`/suppliers/${supplierId}/overview`, opts),
  supplierSubscription: (supplierId: string, opts?: Opts) =>
    apiRequest<{
      subscription: SubscriptionSummary;
      periods: SubscriptionPeriod[] | null;
    }>(`/suppliers/${supplierId}/subscription`, opts),
  supplierSources: (supplierId: string, opts?: Opts) =>
    apiRequest<{ sources: SupplierSource[] }>(
      `/suppliers/${supplierId}/sources`,
      opts,
    ),
  connectedIntegrations: (supplierId: string, opts?: Opts) =>
    apiRequest<{ sources: SupplierSource[] }>(
      `/suppliers/${supplierId}/integrations/connected`,
      opts,
    ),
  connectShopify: (supplierId: string, shop: string) =>
    post<ConnectStarted>(
      `/suppliers/${supplierId}/integrations/shopify/connect`,
      {
        shop,
      },
    ),
  connectWooCommerce: (supplierId: string, storeUrl: string) =>
    post<ConnectStarted>(
      `/suppliers/${supplierId}/integrations/woocommerce/connect`,
      { storeUrl },
    ),
  disconnectSource: (supplierId: string, sourceId: string) =>
    post<DisconnectResult>(
      `/suppliers/${supplierId}/sources/${sourceId}/disconnect`,
    ),
  supplierMembers: (supplierId: string, opts?: Opts) =>
    apiRequest<{ members: SupplierMember[] }>(
      `/suppliers/${supplierId}/members`,
      opts,
    ),
  changeSupplierMemberRole: (
    supplierId: string,
    memberId: string,
    role: SupplierRole,
  ) =>
    apiRequest<{ member: SupplierMember }>(
      `/suppliers/${supplierId}/members/${memberId}`,
      { method: 'PATCH', body: { role } },
    ),
  removeSupplierMember: (supplierId: string, memberId: string) =>
    apiRequest<void>(`/suppliers/${supplierId}/members/${memberId}`, {
      method: 'DELETE',
    }),
  leaveSupplier: (supplierId: string) =>
    post<void>(`/suppliers/${supplierId}/leave`),
  supplierInvitations: (supplierId: string, opts?: Opts) =>
    apiRequest<{ invitations: SupplierInvitation[] }>(
      `/suppliers/${supplierId}/invitations`,
      opts,
    ),
  inviteToSupplier: (
    supplierId: string,
    input: { email: string; role: SupplierRole },
  ) =>
    post<{ invitation: SupplierInvitation }>(
      `/suppliers/${supplierId}/invitations`,
      input,
    ),
  resendSupplierInvitation: (supplierId: string, invitationId: string) =>
    post<{ invitation: SupplierInvitation }>(
      `/suppliers/${supplierId}/invitations/${invitationId}/resend`,
    ),
  revokeSupplierInvitation: (supplierId: string, invitationId: string) =>
    post<void>(`/suppliers/${supplierId}/invitations/${invitationId}/revoke`),

  // Platform admin (HU-030, HU-039, HU-040). PLATFORM_ADMIN only; a 404 for
  // everyone else.
  staffSupplierRequests: (status: SupplierRequestStatus | 'ALL', opts?: Opts) =>
    apiRequest<{ requests: StaffSupplierRequest[] }>(
      `/platform/supplier-requests?status=${status}`,
      opts,
    ),
  approveSupplierRequest: (requestId: string, note?: string) =>
    post<{ request: StaffSupplierRequest }>(
      `/platform/supplier-requests/${requestId}/approve`,
      note ? { note } : {},
    ),
  rejectSupplierRequest: (requestId: string, reason: string) =>
    post<{ request: StaffSupplierRequest }>(
      `/platform/supplier-requests/${requestId}/reject`,
      { reason },
    ),
  staffSuppliers: (opts?: Opts) =>
    apiRequest<{ suppliers: StaffSupplier[] }>('/platform/suppliers', opts),
  staffSubscription: (supplierId: string, opts?: Opts) =>
    apiRequest<SubscriptionHistory>(
      `/platform/suppliers/${supplierId}/subscription`,
      opts,
    ),
  registerSubscriptionPeriod: (
    supplierId: string,
    input: { startsAt: string; endsAt: string; paymentReference: string },
  ) =>
    post<{ period: SubscriptionPeriod; subscription: SubscriptionSummary }>(
      `/platform/suppliers/${supplierId}/subscription-periods`,
      input,
    ),
  shopifyAppStatus: (supplierId: string, opts?: Opts) =>
    apiRequest<ShopifyAppStatus>(
      `/platform/suppliers/${supplierId}/shopify-app`,
      opts,
    ),
  saveShopifyApp: (
    supplierId: string,
    input: { clientId: string; clientSecret: string },
  ) =>
    apiRequest<ShopifyAppStatus>(
      `/platform/suppliers/${supplierId}/shopify-app`,
      { method: 'PUT', body: input },
    ),
  staffSources: (supplierId?: string, opts?: Opts) =>
    apiRequest<{ sources: StaffSource[] }>(
      `/platform/sources${supplierId ? `?supplierId=${supplierId}` : ''}`,
      opts,
    ),
  staffSource: (sourceId: string, opts?: Opts) =>
    apiRequest<{ source: StaffSourceDetail }>(
      `/platform/sources/${sourceId}`,
      opts,
    ),
  registerSource: (input: RegisterSourceInput) =>
    post<{ source: StaffSourceDetail }>('/platform/sources', input),
  activateSource: (
    sourceId: string,
    input: { basis: PermissionBasis; reference: string; verifiedAt?: string },
  ) =>
    post<{ source: StaffSourceDetail }>(
      `/platform/sources/${sourceId}/activate`,
      input,
    ),
  pauseSource: (sourceId: string, reason: string) =>
    post<{ source: StaffSourceDetail }>(`/platform/sources/${sourceId}/pause`, {
      reason,
    }),
  resumeSource: (sourceId: string, reason: string) =>
    post<{ source: StaffSourceDetail }>(
      `/platform/sources/${sourceId}/resume`,
      { reason },
    ),
  sourceUrls: (sourceId: string, opts?: Opts) =>
    apiRequest<{ urls: string[] }>(`/platform/sources/${sourceId}/urls`, opts),
  replaceSourceUrls: (sourceId: string, urls: string[]) =>
    apiRequest<{ urls: string[] }>(`/platform/sources/${sourceId}/urls`, {
      method: 'PUT',
      body: { urls },
    }),
  // Own catalog, integrations, analytics and audit (HU-053..HU-059).
  supplierCatalog: (supplierId: string, query: CatalogQuery, opts?: Opts) =>
    apiRequest<CatalogPage>(
      `/suppliers/${supplierId}/catalog${queryString({ ...query })}`,
      opts,
    ),
  supplierSyncErrors: (supplierId: string, sourceId: string, opts?: Opts) =>
    apiRequest<SyncErrors>(
      `/suppliers/${supplierId}/sources/${sourceId}/sync-errors`,
      opts,
    ),
  supplierIntegrations: (supplierId: string, opts?: Opts) =>
    apiRequest<{ integrations: IntegrationDetail[] }>(
      `/suppliers/${supplierId}/integrations`,
      opts,
    ),
  supplierIntegration: (supplierId: string, sourceId: string, opts?: Opts) =>
    apiRequest<IntegrationDetail>(
      `/suppliers/${supplierId}/integrations/${sourceId}`,
      opts,
    ),
  reconnectIntegration: (supplierId: string, sourceId: string) =>
    post<ConnectStarted>(
      `/suppliers/${supplierId}/integrations/${sourceId}/reconnect`,
    ),
  syncIntegrationNow: (supplierId: string, sourceId: string) =>
    post<SyncNowResult>(
      `/suppliers/${supplierId}/integrations/${sourceId}/sync`,
    ),
  supplierAnalytics: (supplierId: string, opts?: Opts) =>
    apiRequest<SupplierAnalytics>(`/suppliers/${supplierId}/analytics`, opts),
  supplierAudit: (supplierId: string, query: AuditQuery, opts?: Opts) =>
    apiRequest<AuditPage>(
      `/suppliers/${supplierId}/audit${queryString({ ...query })}`,
      opts,
    ),
  platformAudit: (query: AuditQuery, opts?: Opts) =>
    apiRequest<AuditPage>(`/platform/audit${queryString({ ...query })}`, opts),
  revokeSource: (sourceId: string, reason: string) =>
    post<{ source: StaffSourceDetail }>(
      `/platform/sources/${sourceId}/revoke`,
      { reason },
    ),
  syncSourceNow: (sourceId: string, reason: string) =>
    post<SyncNowResult>(`/platform/sources/${sourceId}/sync`, { reason }),
  sourceRuns: (sourceId: string, opts?: Opts) =>
    apiRequest<{ runs: SourceRun[] }>(
      `/platform/sources/${sourceId}/runs`,
      opts,
    ),
};
