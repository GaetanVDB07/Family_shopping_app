import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { login, saved, test } from './connectivity-fixture';
import { admin } from './local';

// Each case owns a shopper and family.
test.describe.configure({ mode: 'parallel' });
// Playwright can only drop requests that don't pass through a service worker.
test.use({ serviceWorkers: 'block' });

test('a delete survives closing the app during Undo', async ({ page, family }) => {
  await login(page, family.email, family.password);
  await page.getByRole('button', { name: 'Peren verwijderen', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Ongedaan maken', exact: true })).toBeVisible();
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => saved(family.id)).toEqual([]);
});

test('an invitation survives the confirmation mail', async ({ page, browser, baseURL, family }) => {
  await page.goto(`/family-setup?code=${family.code}`);
  await page.getByRole('button', { name: /Maak er een aan/ }).tap();
  let metadata: Record<string, string> = {};
  await page.route('**/auth/v1/signup**', route => {
    metadata = route.request().postDataJSON().data;
    return route.fulfill({ json: { id: randomUUID(), email: 'noor@example.invalid', identities: [] } });
  });
  await page.getByLabel('Naam', { exact: true }).fill('Noor');
  await page.getByLabel('Email').fill('noor@example.invalid');
  await page.getByLabel('Wachtwoord', { exact: true }).fill('Signup-test-2026!');
  await page.getByRole('button', { name: 'Account aanmaken' }).tap();
  await expect(page.getByText(/Controleer je inbox/)).toBeVisible();
  expect(metadata.invite_code).toBe(family.code);

  const email = `invited-${randomUUID()}@example.invalid`;
  const password = randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: metadata });
  if (error) throw error;
  const device = await browser.newContext({ baseURL, hasTouch: true });
  try {
    const other = await device.newPage();
    await login(other, email, password);
    await expect(other.getByLabel('Familie Code')).toHaveValue(family.code);
    await other.getByRole('button', { name: 'Bij Familie Voegen' }).tap();
    await expect(other.getByRole('button', { name: 'Peren afvinken', exact: true })).toBeVisible();
  } finally {
    await device.close();
    await admin.auth.admin.deleteUser(data.user.id);
  }
});

test('login errors are Dutch', async ({ page, family }) => {
  await login(page, family.email, 'wrong-password');
  await expect(page.getByRole('alert')).toHaveText('Het e-mailadres of wachtwoord klopt niet.');
});
