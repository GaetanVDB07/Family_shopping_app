import { test as base, type Page } from '@playwright/test';
import { admin, assertLocal, createShopper } from './local';

export const test = base.extend<{ family: { id: string; code: string; email: string; password: string } }>({
  family: async ({ request, baseURL }, use) => {
    assertLocal(baseURL);
    const { id: userId, email, password, headers } = await createShopper();
    try {
      const response = await request.post('/api/families', { headers, data: { name: 'Familie De Smet' } });
      const { family } = await response.json();
      const { error: insertError } = await admin.from('grocery_items').insert({
        family_id: family.id, name: 'Peren', completed: false, added_by: userId, added_by_name: 'Sam', sort_order: 0,
      });
      if (insertError) throw insertError;
      await use({ id: family.id, code: family.code, email, password });
    } finally {
      await admin.from('families').delete().eq('created_by', userId);
      await admin.auth.admin.deleteUser(userId);
    }
  },
});

export async function login(page: Page, email: string, password: string) {
  await page.goto('/');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Wachtwoord', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Inloggen' }).tap();
}

export const saved = async (familyId: string) => (await admin.from('grocery_items').select('name, completed')
  .eq('family_id', familyId).is('archived_at', null).order('name')).data;
