import { apiRequest, type RequestOptions } from './client';
import type {
  Clinic,
  ClinicRole,
  Invitation,
  InvitationLookup,
  Member,
  MyClinic,
  Profile,
  SessionSummary,
  SpecialtyOption,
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
    input: { name?: string; specialty?: string },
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
};
