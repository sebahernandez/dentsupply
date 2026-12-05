import type { Writable } from 'node:stream';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PARAMS_PROVIDER_TOKEN } from 'nestjs-pino';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { Specialty, type PrismaClient } from '@dentsupply/db';
import { MemoryObjectStorage } from '@dentsupply/ingestion';
import { AppModule } from '../../src/app.module.js';
import { OBJECT_STORAGE } from '../../src/lists/lists.config.js';
import { pinoHttpOptions } from '../../src/logging.js';
import {
  SEARCH_CONFIG,
  loadSearchConfig,
  type SearchConfig,
} from '../../src/search/search.config.js';
import { PRISMA } from '../../src/database.module.js';
import { SHOPIFY_EGRESS } from '../../src/integrations/integrations.config.js';
import type { EgressClient } from '@dentsupply/egress';
import { CLOCK } from '../../src/clinics/application/ports/clock.port.js';
import { FakeClock } from './clock.js';
import { MAILER } from '../../src/identity/application/ports/mailer.port.js';
import {
  IDENTITY_CONFIG,
  loadIdentityConfig,
  type IdentityConfig,
} from '../../src/identity/identity.config.js';
import {
  InMemoryMailer,
  extractToken,
} from '../../src/identity/infrastructure/mail/in-memory-mailer.js';

export const WEB_ORIGIN = 'http://localhost:3000';
export const STRONG_PASSWORD = 'correct horse battery staple';

export interface TestApp {
  app: INestApplication<App>;
  prisma: PrismaClient;
  mailer: InMemoryMailer;
  /** Controls the time seen by clinics/invitations (7-day expiry). */
  clock: FakeClock;
  config: IdentityConfig;
  /** In-memory private file storage (never S3 in tests). */
  storage: MemoryObjectStorage;
  /** supertest agent-less request against the app. */
  http: () => ReturnType<typeof request>;
  close: () => Promise<void>;
}

export interface TestAppExtras {
  /** Overrides of the search configuration (for example trusted proxies). */
  search?: Partial<SearchConfig>;
  /** Captures what the request logger writes (at info level). */
  logStream?: Writable;
  /** Egress client of the Shopify integration (points at a local mock). */
  shopifyEgress?: EgressClient;
}

export async function createTestApp(
  configOverride: Partial<IdentityConfig> = {},
  extras: TestAppExtras = {},
): Promise<TestApp> {
  const mailer = new InMemoryMailer();
  const clock = new FakeClock();
  const config = { ...loadIdentityConfig(), ...configOverride };
  const storage = new MemoryObjectStorage(() => clock.now());
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MAILER)
    .useValue(mailer)
    .overrideProvider(CLOCK)
    .useValue(clock)
    .overrideProvider(IDENTITY_CONFIG)
    .useValue(config)
    .overrideProvider(OBJECT_STORAGE)
    .useValue(storage);
  if (extras.search) {
    builder = builder.overrideProvider(SEARCH_CONFIG).useValue({
      ...loadSearchConfig(process.env, config.secureCookies),
      ...extras.search,
    });
  }
  if (extras.shopifyEgress) {
    builder = builder
      .overrideProvider(SHOPIFY_EGRESS)
      .useValue(extras.shopifyEgress);
  }
  if (extras.logStream) {
    builder = builder
      .overrideProvider(PARAMS_PROVIDER_TOKEN)
      .useValue({ pinoHttp: [pinoHttpOptions('info'), extras.logStream] });
  }
  const moduleRef = await builder.compile();
  // Body parsing is owned by @thallesp/nestjs-better-auth (see main.ts).
  const app = moduleRef.createNestApplication<INestApplication<App>>({
    bodyParser: false,
  });
  await app.init();
  const prisma = app.get<PrismaClient>(PRISMA);
  return {
    app,
    prisma,
    mailer,
    clock,
    config,
    storage,
    http: () => request(app.getHttpServer()),
    close: () => app.close(),
  };
}

export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE users, sessions, accounts, verifications, one_time_tokens, audit_events, clinics, clinic_memberships, clinic_invitations, suppliers, brands, canonical_categories, anonymous_visitors, anonymous_ip_searches, pending_searches, search_history_entries, list_processing_requests, version_search_requests, storage_deletions, analytics_weeks CASCADE',
  );
}

let counter = 0;
export function uniqueEmail(prefix = 'user'): string {
  counter += 1;
  return `${prefix}.${Date.now()}.${counter}@example.test`;
}

export interface RegisterOverrides {
  name?: string;
  email?: string;
  accountType?: string;
  specialty?: string | null;
  password?: string;
}

export function registrationBody(overrides: RegisterOverrides = {}) {
  return {
    name: 'Dra. Camila Rojas',
    email: uniqueEmail(),
    accountType: 'PROFESSIONAL',
    specialty: Specialty.ORTHODONTICS,
    password: STRONG_PASSWORD,
    ...overrides,
  };
}

/** Registers and verifies an account through the public API. */
export async function createVerifiedUser(
  t: TestApp,
  overrides: RegisterOverrides = {},
): Promise<{ email: string; password: string; userId: string }> {
  const body = registrationBody(overrides);
  await t.http().post('/auth/register').send(body).expect(202);
  const token = extractToken(t.mailer.last(body.email.trim().toLowerCase()));
  await t.http().post('/auth/verify-email').send({ token }).expect(200);
  const user = await t.prisma.user.findUniqueOrThrow({
    where: { email: body.email.trim().toLowerCase() },
  });
  t.mailer.clear();
  return { email: user.email, password: body.password, userId: user.id };
}

/** Logs in and returns the Cookie header to send on later requests. */
export async function login(
  t: TestApp,
  email: string,
  password: string = STRONG_PASSWORD,
): Promise<string> {
  const res = await t
    .http()
    .post('/auth/login')
    .set('Origin', WEB_ORIGIN)
    .send({ email, password })
    .expect(200);
  return cookieHeader(res.headers['set-cookie']);
}

/** Collapses Set-Cookie headers into a Cookie request header value. */
export function cookieHeader(setCookie: string[] | string | undefined): string {
  const list = Array.isArray(setCookie)
    ? setCookie
    : setCookie
      ? [setCookie]
      : [];
  return list
    .map((cookie) => cookie.split(';')[0]!)
    .filter((pair) => !pair.endsWith('='))
    .join('; ');
}

/** Creates a verified account that signs in with Google only (no password). */
export async function createGoogleOnlyUser(
  t: TestApp,
  overrides: { email?: string; specialty?: Specialty | null } = {},
): Promise<{ email: string; userId: string; googleSub: string }> {
  const email = overrides.email ?? uniqueEmail('google');
  const googleSub = `google-sub-${Date.now()}-${counter++}`;
  const user = await t.prisma.user.create({
    data: {
      name: 'Google User',
      email,
      emailVerified: true,
      // A Google account with a specialty is a complete PROFESSIONAL.
      accountType: 'PROFESSIONAL',
      specialty:
        overrides.specialty === undefined
          ? Specialty.GENERAL_DENTISTRY
          : overrides.specialty,
      accounts: { create: { accountId: googleSub, providerId: 'google' } },
    },
  });
  return { email: user.email, userId: user.id, googleSub };
}
