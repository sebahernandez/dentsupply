import { expect, type Page } from '@playwright/test';
import { linkTo, relative, waitForMail } from './mailpit';

/** Must match `webPort` in playwright.config.ts (the API's trusted origin). */
export const WEB_ORIGIN = 'http://localhost:3100';

export const PASSWORD = 'correct horse battery staple';
export const NEW_PASSWORD = 'another long passphrase 2026';

let counter = 0;

/** Unique, lowercase address per call (tests share one database and Mailpit). */
export function uniqueEmail(prefix = 'user'): string {
  counter += 1;
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}.${Date.now()}.${counter}.${random}@example.test`;
}

export interface TestUser {
  name: string;
  email: string;
  password: string;
}

export function newUser(prefix = 'user', name = 'Camila Rojas'): TestUser {
  return { name, email: uniqueEmail(prefix), password: PASSWORD };
}

/** Registers and verifies an account through the API (fast test setup). */
export async function createVerifiedUser(
  page: Page,
  user: TestUser,
  specialty = 'GENERAL_DENTISTRY',
  accountType: 'PROFESSIONAL' | 'SUPPLIER' = 'PROFESSIONAL',
): Promise<void> {
  const origin = WEB_ORIGIN;
  const register = await page.request.post('/api/auth/register', {
    headers: { origin },
    data: {
      name: user.name,
      email: user.email,
      accountType,
      // A SUPPLIER account must not send a specialty.
      ...(accountType === 'PROFESSIONAL' ? { specialty } : {}),
      password: user.password,
    },
  });
  expect(register.status()).toBe(202);
  const mail = await waitForMail(user.email, /Confirma tu correo/);
  const token = new URL(linkTo(mail, '/verify-email')).searchParams.get(
    'token',
  );
  const verify = await page.request.post('/api/auth/verify-email', {
    headers: { origin },
    data: { token },
  });
  expect(verify.status()).toBe(200);
}

/** Signs in through the UI form and waits for the landing page. */
export async function signInViaUi(
  page: Page,
  user: Pick<TestUser, 'email' | 'password'>,
  path = '/sign-in',
): Promise<void> {
  await page.goto(path);
  await page.getByLabel('Correo electrónico').fill(user.email);
  await page.getByLabel('Contraseña').fill(user.password);
  await page.getByRole('button', { name: 'Ingresar' }).click();
}

/** Verified account + signed-in session on `page`, via the API. */
export async function signedInUser(
  page: Page,
  prefix = 'user',
  name = 'Camila Rojas',
): Promise<TestUser> {
  const user = newUser(prefix, name);
  await createVerifiedUser(page, user);
  const login = await page.request.post('/api/auth/login', {
    headers: { origin: WEB_ORIGIN },
    data: { email: user.email, password: user.password },
  });
  expect(login.status()).toBe(200);
  return user;
}

/** Verified SUPPLIER account + signed-in session on `page`, via the API. */
export async function signedInSupplier(
  page: Page,
  prefix = 'supplier',
  name = 'Marcela Proveedora',
): Promise<TestUser> {
  const user = newUser(prefix, name);
  await createVerifiedUser(page, user, undefined, 'SUPPLIER');
  const login = await page.request.post('/api/auth/login', {
    headers: { origin: WEB_ORIGIN },
    data: { email: user.email, password: user.password },
  });
  expect(login.status()).toBe(200);
  return user;
}

export { linkTo, relative, waitForMail };
