import { expect, test } from '@playwright/test';
import { admin, assertLocal, createShopper } from './local';

test('shared shopping respects membership, live updates and a cached family switch', async ({ request, page, baseURL }) => {
  assertLocal(baseURL);
  test.setTimeout(90_000);
  const ids: string[] = [];
  async function shopper() {
    const account = await createShopper();
    ids.push(account.id);
    const api = (method: string, path: string, data?: object) =>
      request.fetch('/api/' + path, { method, headers: account.headers, data });
    return { ...account, api };
  }
  try {
    const owner = await shopper();
    const member = await shopper();
    const create = async (name: string) => {
      const response = await owner.api('POST', 'families', { name });
      expect(response.status()).toBe(201);
      return (await response.json()).family;
    };
    const a = await create('Aardbei');
    const b = await create('Banaan');
    for (const [family, store] of [[a, 'SPAR'], [b, 'ALDI']] as const) {
      expect((await owner.api('POST', 'shopping/' + family.id, { action: 'favoriteStores', stores: [store] })).ok()).toBe(true);
    }
    const shared = { familyId: a.id, name: 'Yoghurt', completed: true, notes: 'Vol' };
    const inserted = await owner.api('POST', 'grocery-items', shared);
    expect(inserted.ok()).toBe(true);
    const item = await inserted.json();
    const read = async () => {
      const result = await member.client.from('grocery_items').select('id').eq('id', item.id);
      if (result.error) throw result.error;
      return result.data;
    };
    expect(await read()).toEqual([]);
    const outsider = member.client.channel('shopping:' + a.id, {
      config: { private: true, presence: { key: member.id } },
    });
    try {
      const access = await new Promise<string>(resolve => {
        outsider.on('presence', { event: 'sync' }, () => {}).subscribe(status => resolve(status));
      });
      expect(access).toBe('CHANNEL_ERROR');
    } finally {
      await member.client.removeChannel(outsider);
    }
    expect((await member.api('GET', 'grocery-items/' + a.id)).status()).toBe(403);
    expect((await member.api('POST', 'families/join', { code: a.code })).ok()).toBe(true);
    expect(await read()).toEqual([{ id: item.id }]);
    const visible = await member.client.from('families').select('id');
    expect(visible.data).toEqual([{ id: a.id }]);
    const memberships = await member.client.from('family_members').select('user_id,family_id');
    expect(memberships.data).toEqual([{ user_id: member.id, family_id: a.id }]);
    const privateCode = await member.client.from('families').select('code');
    expect(privateCode.error?.code).toBe('42501');
    const forbiddenWrite = await member.client.from('grocery_items')
      .update({ name: 'Ongewenst' }).eq('id', item.id).select('id');
    expect(forbiddenWrite.error?.code).toBe('42501');

    await page.goto('/');
    await page.getByLabel('Email').fill(member.email);
    await page.getByLabel('Wachtwoord').fill(member.password);
    await page.getByRole('button', { name: 'Inloggen' }).tap();
    await expect(page.getByText('Yoghurt', { exact: true })).toBeVisible();
    const presence = owner.client.channel('shopping:' + a.id, {
      config: { private: true, presence: { key: owner.id } },
    });
    try {
      presence.on('presence', { event: 'sync' }, () => {}).subscribe(status => {
        if (status === 'SUBSCRIBED') void presence.track({ listId: null });
      });
      await expect(page.getByText('1 ander gezinslid winkelt mee')).toBeVisible({ timeout: 15_000 });
      await presence.untrack();
      await expect(page.getByText('1 ander gezinslid winkelt mee')).toHaveCount(0);
    } finally {
      await owner.client.removeChannel(presence);
    }
    // Retry an idempotent edit until the browser's Realtime subscription is ready.
    await expect(async () => {
      const edited = await owner.api('PATCH', 'grocery-items/' + item.id, { familyId: a.id, notes: 'Halfvol' });
      expect(edited.ok()).toBe(true);
      await expect(page.getByText('Halfvol', { exact: true })).toBeVisible({ timeout: 1_500 });
    }).toPass({ timeout: 15_000 });
    expect((await owner.api('DELETE', `grocery-items/${item.id}?familyId=${a.id}`)).ok()).toBe(true);
    await expect(page.getByText('Yoghurt', { exact: true })).toHaveCount(0);
    const restored = await owner.api('PATCH', 'grocery-items/' + item.id, {
      familyId: a.id, completed: false, notes: null,
    });
    expect((await restored.json()).notes).toBeNull();
    await expect(page.getByText('Yoghurt', { exact: true })).toBeVisible();
    await expect(page.getByText('Halfvol', { exact: true })).toHaveCount(0);

    expect((await member.api('POST', 'families/join', { code: b.code })).ok()).toBe(true);
    await page.reload();
    await page.route('**/api/product?barcode=3428271160068', route => route.fulfill({ json: {
      product: null, unavailable: [], observations: [],
      promotions: ['SPAR', 'ALDI'].map(store => ({ store, cents: 100, until: '2026-12-15', conditions: [] })),
    } }));
    for (const name of ['Banaan', 'Aardbei', 'Banaan']) {
      await page.getByRole('button', { name: 'Wissel van familie' }).tap();
      await page.getByRole('menuitem', { name }).tap();
      await expect(page.getByRole('heading', { name })).toBeVisible();
      await page.getByRole('button', { name: 'Menu openen' }).click();
      await page.getByRole('menuitem', { name: 'Prijzen', exact: true }).click();
      const prices = page.getByRole('dialog');
      await expect(prices.getByText(name === 'Banaan' ? 'ALDI' : 'SPAR', { exact: true })).toBeVisible();
      await expect(prices.getByText(name === 'Banaan' ? 'SPAR' : 'ALDI', { exact: true })).toHaveCount(0);
      await expect(prices.getByRole('combobox')).toHaveCount(0);
      await prices.getByRole('button', { name: 'Sluiten' }).click();
      await page.getByRole('button', { name: 'Scan', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByLabel('Barcode', { exact: true }).fill('3428271160068');
      await dialog.getByRole('button', { name: 'Product en prijzen zoeken' }).click();
      await expect(dialog.getByText(/^(SPAR|ALDI)/).first()).toHaveText(
        name === 'Banaan' ? /ALDI.*Favoriet/ : /SPAR.*Favoriet/);
      await dialog.getByRole('button', { name: 'Sluiten' }).click();
    }
    await page.getByRole('button', { name: 'Menu openen' }).tap();
    await page.getByRole('menuitem', { name: 'Instellingen' }).tap();
    await expect(page).toHaveURL(new RegExp('/settings/' + b.id + '$'));
    await expect(page.getByRole('banner').getByText('Banaan')).toBeVisible();
    await expect(page.getByText('ALDI', { exact: true })).toBeVisible();
    await expect(page.getByText('De familiebeheerder kan de winkels wijzigen.')).toBeVisible();
    await expect(page.getByLabel('Winkel zoeken')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'ALDI verwijderen' })).toHaveCount(0);

    const membership = await member.client.from('family_members').select('id').eq('family_id', a.id).single();
    if (membership.error) throw membership.error;
    const removed = await owner.api('DELETE', `family/members/${membership.data.id}?familyId=${a.id}`);
    expect(removed.ok()).toBe(true);
    expect(await read()).toEqual([]);
    expect((await member.api('GET', 'grocery-items/' + a.id)).status()).toBe(403);
    await page.goto('/settings/' + a.id);
    await expect(page).toHaveURL(/\/families$/);
    await expect(page.getByRole('button', { name: 'Lijst kopiëren' })).toHaveCount(0);
  } finally {
    for (const id of ids) {
      await admin.from('families').delete().eq('created_by', id);
      await admin.auth.admin.deleteUser(id);
    }
  }
});
