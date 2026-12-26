import { randomUUID } from 'node:crypto';
import { expect, test as base, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY } = process.env;
const local = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/;
if (!SUPABASE_URL || !local.test(SUPABASE_URL) || !SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_ANON_KEY) {
  throw new Error('The weak signal test requires local Supabase.');
}
const auth = { persistSession: false, autoRefreshToken: false };
const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth });

const test = base.extend<{ family: { id: string; code: string; email: string; password: string } }>({
  family: async ({ request, baseURL }, use) => {
    if (!baseURL || !local.test(baseURL)) throw new Error('A local test server is required.');
    const email = `weak-${randomUUID()}@example.invalid`;
    const password = randomUUID();
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    try {
      const login = await createClient(SUPABASE_URL!, SUPABASE_ANON_KEY!, { auth }).auth.signInWithPassword({ email, password });
      if (login.error) throw login.error;
      const response = await request.post('/api/families', {
        headers: { Authorization: `Bearer ${login.data.session.access_token}` }, data: { name: 'Familie De Smet' },
      });
      const { family } = await response.json();
      const { error: insertError } = await admin.from('grocery_items').insert({
        family_id: family.id, name: 'Peren', completed: false, added_by: data.user.id, added_by_name: 'Sam', sort_order: 0,
      });
      if (insertError) throw insertError;
      await use({ id: family.id, code: family.code, email, password });
    } finally {
      await admin.from('families').delete().eq('created_by', data.user.id);
      await admin.auth.admin.deleteUser(data.user.id);
    }
  },
});
// Playwright can only drop requests that don't pass through a service worker.
test.use({ serviceWorkers: 'block' });

async function login(page: Page, email: string, password: string) {
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Wachtwoord', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Inloggen' }).tap();
}
const saved = async (familyId: string) => (await admin.from('grocery_items').select('name, completed')
  .eq('family_id', familyId).is('archived_at', null).order('name')).data;

test('changes on a weak signal are kept and sent once', async ({ page, family }) => {
  await login(page, family.email, family.password);
  await expect(page.getByRole('button', { name: 'Peren afvinken', exact: true })).toBeVisible();
  let reachable = false;
  await page.route(/\/api\/grocery-items/, async route => {
    if (reachable || route.request().method() === 'GET') return route.continue();
    // The server saves the add, but its answer never arrives.
    if (route.request().method() === 'POST') await route.fetch();
    return route.abort('connectionreset');
  });
  await page.getByPlaceholder('Voeg een item toe...').fill('Melk');
  await page.getByRole('button', { name: 'Voeg toe (Melk)' }).tap();
  await expect(page.getByRole('button', { name: 'Melk afvinken', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Peren afvinken', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Peren afvinken ongedaan maken' })).toBeVisible();
  await expect(page.getByText('Sommige wijzigingen konden nog niet')).toBeVisible();
  await expect(page.getByText('Failed to fetch')).toHaveCount(0);
  // Check again after the failed replay's refresh, before recovery can hide a duplicate.
  await expect(page.getByRole('button', { name: 'Melk afvinken', exact: true })).toBeVisible();
  reachable = true;
  // No tap needed: the open list tries again by itself.
  await expect(page.getByText('Sommige wijzigingen konden nog niet')).toHaveCount(0, { timeout: 25_000 });
  await expect.poll(() => saved(family.id)).toEqual([{ name: 'Melk', completed: false }, { name: 'Peren', completed: true }]);
  await expect(page.getByText('Melk', { exact: true })).toHaveCount(1);
});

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
