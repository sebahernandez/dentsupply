import { expect } from 'vitest';
import type { Test } from 'supertest';
import { extractToken } from '../../src/identity/infrastructure/mail/in-memory-mailer.js';
import {
  WEB_ORIGIN,
  createTestApp,
  createVerifiedUser,
  login,
  resetDatabase,
  type RegisterOverrides,
  type TestApp,
} from './app.js';
import { runGoogleFlow } from './google.js';
import { MockOidcProvider } from './mock-oidc.js';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** A signed-in professional with request helpers bound to their session. */
export interface Actor {
  email: string;
  name: string;
  password: string;
  userId: string;
  cookie: string;
  req: (method: Method, path: string, body?: unknown) => Test;
}

export function actorFrom(
  t: TestApp,
  user: { email: string; password: string; userId: string },
  cookie: string,
  name: string,
): Actor {
  return {
    ...user,
    name,
    cookie,
    req: (method, path, body) => {
      const request = t
        .http()
        [method](path)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', cookie);
      return body === undefined ? request : request.send(body as object);
    },
  };
}

/** Registers, verifies and signs in a professional through the public API. */
export async function signedInUser(
  t: TestApp,
  overrides: RegisterOverrides = {},
): Promise<Actor> {
  const name = overrides.name ?? 'Dra. Camila Rojas';
  const user = await createVerifiedUser(t, { ...overrides, name });
  const cookie = await login(t, user.email, user.password);
  return actorFrom(t, user, cookie, name);
}

export async function createClinic(
  admin: Actor,
  body: { name?: string; rut?: string } = {},
): Promise<string> {
  const res = await admin
    .req('post', '/clinics', { name: 'Clínica Sonrisa', ...body })
    .expect(201);
  return res.body.clinic.id as string;
}

/** Invites by email and returns the raw link token read from the mailbox. */
export async function inviteByEmail(
  t: TestApp,
  admin: Actor,
  clinicId: string,
  email: string,
  role: 'ADMIN' | 'MEMBER' = 'MEMBER',
): Promise<{ token: string; invitationId: string }> {
  t.mailer.clear();
  const res = await admin
    .req('post', `/clinics/${clinicId}/invitations`, { email, role })
    .expect(202);
  return {
    token: extractToken(t.mailer.last(email.trim().toLowerCase())),
    invitationId: res.body.invitation.id as string,
  };
}

/** Invites `member` and has them accept; returns their membership id. */
export async function addMember(
  t: TestApp,
  admin: Actor,
  clinicId: string,
  member: Actor,
  role: 'ADMIN' | 'MEMBER' = 'MEMBER',
): Promise<string> {
  const { token } = await inviteByEmail(t, admin, clinicId, member.email, role);
  await member.req('post', '/invitations/accept', { token }).expect(200);
  const row = await t.prisma.clinicMembership.findUniqueOrThrow({
    where: { clinicId_userId: { clinicId, userId: member.userId } },
  });
  return row.id;
}

/**
 * Test app wired to the mock OIDC provider, for accounts created through
 * Google (HU-008): they have a session but no specialty until they finish
 * their profile.
 */
export async function withGoogleApp<T>(
  work: (t: TestApp, mock: MockOidcProvider) => Promise<T>,
): Promise<T> {
  const mock = new MockOidcProvider();
  await mock.start();
  const t = await createTestApp({
    google: {
      clientId: mock.clientId,
      clientSecret: 'mock-client-secret',
      discoveryUrl: mock.discoveryUrl,
    },
  });
  try {
    await resetDatabase(t.prisma);
    return await work(t, mock);
  } finally {
    await t.close();
    await mock.stop();
  }
}

/** Signs in with Google for the first time: session exists, specialty is null. */
export async function googleSignInIncomplete(
  t: TestApp,
  mock: MockOidcProvider,
  email: string,
): Promise<Actor> {
  const result = await runGoogleFlow(t, mock, {
    claims: {
      sub: `mock-sub-${Date.now()}-${email}`,
      email,
      email_verified: true,
      name: 'Persona Google',
    },
  });
  const user = await t.prisma.user.findUniqueOrThrow({ where: { email } });
  expect(user.specialty).toBeNull();
  expect(result.sessionCookie).toContain('dentsupply.session_token=');
  return actorFrom(
    t,
    { email, password: '', userId: user.id },
    result.sessionCookie,
    'Persona Google',
  );
}
