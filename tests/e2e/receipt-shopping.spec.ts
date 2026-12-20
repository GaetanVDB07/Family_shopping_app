import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

const local = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/;
test.use({ serviceWorkers: 'block', viewport: { width: 375, height: 667 } });

test('existing family items follow receipt prices after a confirmed rename', async ({ page, request, baseURL }, info) => {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY } = process.env;
  if (!baseURL || !local.test(baseURL) || !SUPABASE_URL || !local.test(SUPABASE_URL) ||
      !SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_ANON_KEY) throw new Error('Local demo only');
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, options);
  const credentials = { email: randomUUID() + '@example.invalid', password: randomUUID() };
  const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true, user_metadata: { name: 'Sam' } });
  if (created.error) throw created.error;
  const uid = created.data.user.id;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  try {
    const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, options);
    const login = await client.auth.signInWithPassword(credentials);
    if (login.error) throw login.error;
    const headers = { Authorization: 'Bearer ' + login.data.session.access_token };
    const family = await request.post('/api/families', { headers, data: { name: 'De buren' } });
    const familyId = (await family.json()).family.id;
    const endpoint = '/api/shopping/' + familyId;
    const post = async (data: object) => expect((await request.post(endpoint, { headers, data })).ok()).toBe(true);
    await post({ action: 'favoriteStores', stores: ['ALDI'] });
    for (const product of [{ name: 'Koffie', quantity: '2', unit: 'pakken', notes: 'Voor zondag' }, { name: 'Melk' }]) {
      expect((await request.post('/api/grocery-items', { headers, data: { familyId, ...product } })).ok()).toBe(true);
    }
    const price = (name: string, cents: number) => ({ name, cents, barcode: null, discounted: false });
    await post({ action: 'recordReceipt', store: 'ALDI', day: '2025-01-01',
      lines: [price('Koffie 250 g', 325), price('Koffie 500 g', 600), price('Melk', 165)] });
    await page.goto('/');
    await page.getByLabel('Email').fill(credentials.email);
    await page.getByLabel('Wachtwoord', { exact: true }).fill(credentials.password);
    await button('Inloggen').tap();
    await expect(page.getByText('1 zonder prijs')).toBeVisible();
    await expect(page.getByText(/Geschat totaal.*1,65/)).toBeVisible();
    await button('Prijs kiezen voor Koffie').tap();
    await expect(page.getByRole('button', { name: /Koffie 500 g.*6,00/ })).toBeVisible();
    await page.screenshot({ path: info.outputPath('choose-price.png'), scale: 'css' });
    await page.getByRole('button', { name: /Koffie 250 g.*3,25/ }).tap();
    await expect(page.getByLabel('Itemnaam')).toHaveValue('Koffie 250 g');
    await expect(page.getByLabel('Totaalprijs (€)')).toHaveValue('');
    await expect(page.getByText(/Geschat totaal.*6,50/)).toBeVisible();
    await button('Opslaan').tap();
    await expect(button('Koffie 250 g bewerken')).toBeVisible();
    await expect(page.getByText(/Geschat totaal.*8,15/)).toBeVisible();
    await post({ action: 'recordReceipt', store: 'ALDI', day: '2025-02-01', lines: [price('Koffie 250 g', 350)] });
    await page.reload();
    await expect(page.getByText(/Geschat totaal.*8,65/)).toBeVisible();
    await expect(page.getByText('Voor zondag')).toBeVisible();
    await expect(page.getByText('1 zonder prijs')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('list-prices.png'), scale: 'css' });
    const items = await (await request.get('/api/grocery-items/' + familyId, { headers })).json();
    expect(items).toContainEqual(expect.objectContaining({ name: 'Koffie 250 g', priceCents: null, completed: false }));
    expect((await (await request.get(endpoint, { headers })).json()).purchases).toEqual([]);
  } finally {
    await admin.from('families').delete().eq('created_by', uid);
    await admin.auth.admin.deleteUser(uid);
  }
});

test('a matched ticket updates the list, budget and next shop without a second charge', async ({ page, request, baseURL }) => {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY } = process.env;
  if (!baseURL || !local.test(baseURL) || !SUPABASE_URL || !local.test(SUPABASE_URL) ||
      !SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_ANON_KEY) throw new Error('Local demo only');
  const options = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, options);
  const credentials = { email: randomUUID() + '@example.invalid', password: randomUUID() };
  const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
  if (created.error) throw created.error;
  const uid = created.data.user.id;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  try {
    const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, options);
    const login = await client.auth.signInWithPassword(credentials);
    if (login.error) throw login.error;
    const headers = { Authorization: 'Bearer ' + login.data.session.access_token };
    const family = await request.post('/api/families', { headers, data: { name: 'De buren' } });
    const familyId = (await family.json()).family.id;
    const endpoint = '/api/shopping/' + familyId;
    const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' });
    const post = async (data: object) => expect((await request.post(endpoint, { headers, data })).ok()).toBe(true);
    await post({ action: 'favoriteStores', stores: ['SPAR', 'ALDI'], sparStore: 'spar-lichtervelde' });
    await post({ action: 'recordStorePrice', name: 'Melk', store: 'ALDI', cents: 165, day,
      source: 'shelf', barcode: null, discounted: false });
    await post({ action: 'recordStorePrice', name: 'Koffie 250 g', store: 'ALDI', cents: 325, day,
      source: 'receipt', barcode: null, discounted: false });
    await post({ action: 'recordStorePrice', name: 'Koffie 500 g', store: 'spar-lichtervelde', cents: 600, day,
      source: 'receipt', barcode: null, discounted: false });
    await page.route('**' + endpoint, async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), aiReceipts: true } });
    });
    let count = 0;
    const errors = [424, 502];
    await page.route('**/receipt-scan', route => {
      const status = errors.shift();
      if (status) return route.fulfill({ status, json: { message: 'Scan unavailable' } });
      count++;
      if (count === 5) return route.fulfill({ json: { day, chain: 'ALDI', total: 1485,
        truncated: false, hasDiscount: true,
        adjustments: [{ kind: 'discount', cents: 100 }, { kind: 'deposit', cents: 25 }],
        lines: [{ name: 'Wortelen', cents: 150 }, { name: 'Appels', cents: 230, warning: 'Moeilijk leesbaar' },
          { name: 'Peren', cents: 180 }, { name: 'Water', cents: 200 },
          { name: 'Biefstuk', cents: 470, variableWeight: true }, { name: 'Biefstuk', cents: 330, variableWeight: true }] } });
      if (count === 4) return route.fulfill({ json: { day, chain: 'Delhaize', branchId: 'Delhaize:be-10044899',
        total: 220, truncated: false, hasDiscount: false, lines: [{ name: 'Brood', cents: 220, quantity: 1 }] } });
      return route.fulfill({ json: { day, chain: 'SPAR', branchId: count === 3 ? undefined : 'spar-lichtervelde', total: 145, truncated: false, hasDiscount: false,
        lines: [{ name: count === 3 ? 'MELK 1L' : 'Melk', cents: 145, quantity: 1 }] } });
    });
    await page.goto('/');
    await page.getByLabel('Email').fill(credentials.email);
    await page.getByLabel('Wachtwoord', { exact: true }).fill(credentials.password);
    await button('Inloggen').tap();
    const add = page.getByLabel('Voeg een item toe');
    await add.fill('Melk');
    await button('Voeg toe (Melk)').tap();
    await expect(button('Melk afvinken')).toBeVisible();
    await expect(page.getByText(/Per stuk · ALDI.*1,65/)).toBeVisible();
    await button('Winkelmodus').tap();
    await expect(page.getByText(/Geschat totaal.*1,65/)).toBeVisible();
    await button('Stop winkelmodus').tap();
    const photo = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 480; c.height = 960;
      return c.toDataURL('image/jpeg').split(',')[1];
    });
    for (const [i, title] of ['Opgeslagen', 'Al verwerkt'].entries()) {
      const picker = page.waitForEvent('filechooser');
      await button('Kasticket toevoegen').tap();
      await (await picker).setFiles({ name: 'ticket.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo, 'base64') });
      await expect(button('Met OpenAI Terra scannen')).toBeVisible();
      expect(count).toBe(i);
      await button('Met OpenAI Terra scannen').tap();
      if (i === 0) {
        await expect(page.getByRole('alert')).toContainText('OpenAI-tegoed voor kastickets is op');
        await expect(button('Zelf invullen')).toBeEnabled();
        await button('Opnieuw scannen met Terra').tap();
        await expect(page.getByRole('alert')).toContainText('Scannen met Terra is niet gelukt');
        await expect(button('Zelf invullen')).toBeVisible();
        expect((await (await request.get(endpoint, { headers })).json()).receipts).toHaveLength(0);
        await button('Opnieuw scannen met Terra').tap();
      }
      await expect(page.getByRole('heading', { name: title })).toBeVisible();
      await button('Klaar').tap();
      await expect(button('Melk afvinken ongedaan maken')).toBeVisible();
    }
    await button('Menu openen').tap();
    await page.getByRole('menuitem', { name: 'Budget' }).tap();
    await expect(page.getByText('Deze maand met het gezin').locator('..')).toContainText('1,45');
    await button('Sluiten').tap();
    await add.fill('Mel');
    const suggestion = page.getByRole('button', { name: /^Melk.*SPAR Lichtervelde/ });
    await expect(suggestion).toContainText('1,45');
    await expect(suggestion).toContainText('1,65');
    await suggestion.tap();
    await expect(button('Melk afvinken')).toBeVisible();
    expect((await (await request.get(endpoint, { headers })).json()).receipts).toHaveLength(1);
    // A changed product label can't book a second purchase automatically.
    const another = page.waitForEvent('filechooser');
    await button('Kasticket toevoegen').tap();
    await (await another).setFiles({ name: 'second.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo, 'base64') });
    await button('Met OpenAI Terra scannen').tap();
    await expect(button('Kasticket bewaren')).toBeDisabled();
    await button('Ja, SPAR Lichtervelde').tap();
    await expect(page.getByRole('combobox', { name: 'Winkel', exact: true })).toHaveValue('spar-lichtervelde');
    expect(count).toBe(3);
    await button('Kasticket bewaren').tap();
    await expect(page.getByRole('heading', { name: 'Mogelijk dubbel kasticket' })).toBeVisible();
    await button('Dit is een andere aankoop').tap();
    await expect(page.getByLabel('Product 1')).toHaveValue('MELK 1L');
    expect((await (await request.get(endpoint, { headers })).json()).receipts).toHaveLength(1);
    await button('Als aparte aankoop bewaren').tap();
    await button('Klaar').tap();
    expect((await (await request.get(endpoint, { headers })).json()).receipts).toHaveLength(2);
    await expect(button('Melk afvinken')).toBeVisible();
    await button('Menu openen').tap();
    await page.getByRole('menuitem', { name: 'Budget' }).tap();
    await expect(page.getByText('Deze maand met het gezin').locator('..')).toContainText('2,90');
    await button('Sluiten').tap();
    const newStore = page.waitForEvent('filechooser');
    await button('Kasticket toevoegen').tap();
    await (await newStore).setFiles({ name: 'proxy.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo, 'base64') });
    await button('Met OpenAI Terra scannen').tap();
    const star = button('Toevoegen aan gezinsfavorieten');
    await expect(star).toBeVisible();
    await star.tap();
    await expect(page.getByRole('combobox', { name: 'Winkel', exact: true })).toHaveValue('Delhaize:be-10044899');
    const updated = await (await request.get(endpoint, { headers })).json();
    expect(updated.storeKeys.sort()).toEqual(['ALDI', 'Delhaize:be-10044899', 'spar-lichtervelde']);
    expect(updated.receipts).toHaveLength(2);
    await button('Kasticket bewaren').tap();
    await button('Klaar').tap();
    expect((await (await request.get(endpoint, { headers })).json()).receipts)
      .toContainEqual(expect.objectContaining({ store: 'Delhaize:be-10044899', day, totalCents: 220 }));
    await button('Menu openen').tap();
    await page.getByRole('menuitem', { name: 'Budget' }).tap();
    await page.getByRole('button', { name: /Proxy Delhaize Lichtervelde.*Bekijk/ }).tap();
    await page.locator('summary').filter({ hasText: 'Brood' }).tap();
    await page.getByLabel('Per stuk (€)', { exact: true }).fill('2,40');
    await page.getByRole('button', { name: /Gebruik .*2,40 als totaal/ }).tap();
    await button('Wijzigingen bewaren').tap();
    await expect(page.getByText('Kasticket bijgewerkt.')).toBeVisible();
    await expect(page.getByText('Deze maand met het gezin').locator('..')).toContainText('5,30');
    const corrected = await (await request.get(endpoint, { headers })).json();
    expect(corrected.receipts).toHaveLength(3);
    expect(corrected.storePrices).toContainEqual(expect.objectContaining({ name: 'Brood', cents: 240 }));
    expect(corrected.storePrices).not.toContainEqual(expect.objectContaining({ name: 'Brood', cents: 220 }));
    await button('Sluiten').tap();
    await button('Menu openen').tap();
    await page.getByRole('menuitem', { name: 'Prijzen', exact: true }).tap();
    await page.getByRole('combobox', { name: 'Winkel', exact: true }).selectOption('ALDI');
    await page.getByText('Vergelijk 2 prijzen', { exact: false }).tap();
    await expect(page.getByText(/SPAR Lichtervelde .*12,00\/kg/)).toBeVisible();
    await expect(page.getByText(/ALDI .*13,00\/kg/)).toBeVisible();
    const dialog = page.getByRole('dialog');
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await button('Sluiten').tap();
    const longTicket = page.waitForEvent('filechooser');
    await button('Kasticket toevoegen').tap();
    await (await longTicket).setFiles({ name: 'aldi.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo, 'base64') });
    await button('Met OpenAI Terra scannen').tap();
    await expect(page.getByText('1 product te controleren')).toBeVisible();
    await expect(page.getByText('Wortelen', { exact: true })).toHaveCount(0);
    await expect(page.getByText('2 gewogen producten')).toBeVisible();
    await button('Alle 6 producten tonen').tap();
    await expect(page.getByLabel('Regel 5 bewaren')).toBeChecked();
    await expect(page.getByLabel('Regel 6 bewaren')).toBeChecked();
    await expect(page.getByText('Wortelen', { exact: true })).toBeVisible();
    await button('Alleen te controleren regels tonen').tap();
    await page.getByLabel('Product 2').fill('Appels Jonagold');
    await page.getByLabel('Regel 2 bewaren').check();
    await page.reload();
    const usage = page.waitForResponse(response => response.url().endsWith('/api/usage') &&
      response.request().postDataJSON().events.includes('receipt_resumed'));
    await button('Kasticket hervatten').tap();
    await expect(page.getByText('2 gewogen producten')).toBeVisible();
    await expect(page.getByLabel('Product 2')).toHaveValue('Appels Jonagold');
    await expect(page.getByLabel('Regel 2 bewaren')).toBeChecked();
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    expect((await usage).status()).toBe(204);
    expect(count).toBe(5);
    await expect(button('Kasticket bewaren')).toBeDisabled();
    await page.getByLabel(/Controleer de aparte bedragen/).check();
    await button('Kasticket bewaren').tap();
    await button('Klaar').tap();
    await expect(button('Kasticket toevoegen')).toBeVisible();
    const final = await (await request.get(endpoint, { headers })).json();
    expect(final.receipts).toHaveLength(4);
    expect(final.receipts).toContainEqual(expect.objectContaining({ store: 'ALDI', totalCents: 1485 }));
    expect(final.storePrices).toContainEqual(expect.objectContaining({ name: 'Appels Jonagold', cents: 230 }));
    expect(final.storePrices).toContainEqual(expect.objectContaining({ name: 'Water', cents: 200 }));
    expect(final.storePrices).not.toContainEqual(expect.objectContaining({ name: 'Biefstuk' }));
    await button('Menu openen').tap();
    await page.getByRole('menuitem', { name: 'Budget' }).tap();
    await page.getByRole('button', { name: /ALDI.*Bekijk/ }).tap();
    await page.locator('summary').filter({ hasText: 'Biefstuk' }).first().tap();
    await expect(page.getByLabel('Regelbedrag (€)', { exact: true }).first()).toHaveValue('4,70');
    expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  } finally {
    // Let in-flight shopping refreshes finish reading their intercepted responses
    // before tearing down the family and browser context.
    await page.unrouteAll({ behavior: 'wait' });
    await admin.from('families').delete().eq('created_by', uid);
    await admin.auth.admin.deleteUser(uid);
  }
});
