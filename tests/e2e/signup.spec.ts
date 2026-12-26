import { expect, test } from '@playwright/test';
// Keep the same loopback and credential checks when running this case alone.
import './local';

test('signup explains email confirmation when no session is issued', async ({ page }) => {
  await page.route('**/auth/v1/signup*', route => route.fulfill({ json: {
    id: '5375f6c6-bc36-4db4-b4ac-a071a5b503ca', email: 'confirmation@example.invalid',
    role: 'authenticated', aud: 'authenticated', identities: [], user_metadata: {}, app_metadata: {},
  } }));
  await page.goto('/');
  await page.getByText(/Nog geen account/).tap();
  await page.getByLabel('Naam', { exact: true }).fill('Test');
  await page.getByLabel('Email').fill('confirmation@example.invalid');
  await page.getByLabel('Wachtwoord', { exact: true }).fill('Signup-test-2026!');
  await page.getByRole('button', { name: 'Account aanmaken' }).tap();
  await expect(page.getByText(/Controleer je inbox/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Inloggen' })).toBeVisible();
  await expect(page.getByLabel('Wachtwoord', { exact: true })).toHaveValue('');
});
