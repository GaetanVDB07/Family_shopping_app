import { expect } from '@playwright/test';
import { login, saved, test } from './connectivity-fixture';

// Playwright can only drop requests that don't pass through a service worker.
test.use({ serviceWorkers: 'block' });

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
  // The failed replay expands the warning above the list. Let it settle before
  // tapping the next row, and verify that the lost response hid a real write.
  await expect(page.getByText('Sommige wijzigingen konden nog niet')).toBeVisible();
  expect(await saved(family.id)).toEqual([{ name: 'Melk', completed: false }, { name: 'Peren', completed: false }]);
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
