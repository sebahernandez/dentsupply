import { expect, test } from '@playwright/test';
import { signedInUser } from './support/app';

test('home page presents the product and links to sign in and sign up', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'DentSupply' })).toBeVisible();
  await page.getByRole('link', { name: 'Iniciar sesión' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto('/');
  await page.getByRole('link', { name: 'Crear cuenta' }).click();
  await expect(page).toHaveURL(/\/sign-up$/);
});

test('signed-in visitors skip the landing page', async ({ page }) => {
  await signedInUser(page, 'home');
  await page.goto('/');
  await expect(page).toHaveURL(/\/clinics$/);
});
