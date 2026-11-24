import type { Response } from 'supertest';
import { WEB_ORIGIN, type TestApp } from '../support/app.js';
import {
  CatalogSeeder,
  SEEDED,
  type SeededSource,
} from '../support/catalog.js';

export const VISITOR_COOKIE = 'dentsupply.visitor';

export interface SearchWorld {
  seeder: CatalogSeeder;
  associate: SeededSource;
  external: SeededSource;
}

/** Canonical catalog plus one ASSOCIATE and one EXTERNAL supplier. */
export async function seedWorld(t: TestApp): Promise<SearchWorld> {
  const seeder = new CatalogSeeder(t.prisma);
  await seeder.loadCanonical();
  const associate = await seeder.source('Fuente Asociada', 'ASSOCIATE');
  const external = await seeder.source('Fuente Externa', 'EXTERNAL');
  await seeder.publish(associate.sourceId, Object.values(SEEDED.associate));
  await seeder.publish(external.sourceId, Object.values(SEEDED.external));
  return { seeder, associate, external };
}

export interface AnonOptions {
  /** Cookie header to send (the visitor cookie of an earlier response). */
  cookie?: string;
  /** Client IP, sent as X-Forwarded-For (the test peer is loopback = trusted). */
  ip?: string;
}

let ipCounter = 0;
/** A fresh documentation-range IPv4 address per call. */
export function freshIp(): string {
  ipCounter += 1;
  return `203.0.113.${(ipCounter % 250) + 1}`;
}

/** An anonymous POST /search. */
export function anonSearch(
  t: TestApp,
  body: unknown,
  options: AnonOptions = {},
) {
  let req = t.http().post('/search').set('Origin', WEB_ORIGIN);
  if (options.ip) req = req.set('X-Forwarded-For', options.ip);
  if (options.cookie) req = req.set('Cookie', options.cookie);
  return req.send(body as object);
}

/** The visitor cookie (name=value) set by a response, if any. */
export function visitorCookieOf(res: Response): string | null {
  const raw = res.headers['set-cookie'] as string[] | string | undefined;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const found = list.find((c) => c.startsWith(`${VISITOR_COOKIE}=`));
  return found ? (found.split(';')[0] as string) : null;
}

/** The raw Set-Cookie header of the visitor cookie (attributes included). */
export function visitorSetCookie(res: Response): string | null {
  const raw = res.headers['set-cookie'] as string[] | string | undefined;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.find((c) => c.startsWith(`${VISITOR_COOKIE}=`)) ?? null;
}

export const titlesOf = (body: {
  results: { kind: string; name?: string; title?: string | null }[];
}): string[] => body.results.map((r) => r.name ?? r.title ?? '');
