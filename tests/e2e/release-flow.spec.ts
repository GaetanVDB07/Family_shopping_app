import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey || !/^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(supabaseUrl)) {
  throw new Error('Release E2E tests require local Supabase and its service-role key.');
}

const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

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

test.describe.serial('mobile release flow', () => {
  const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const email = `release-${runId}@example.invalid`;
  const password = 'Release-Test-2026!';
  const familyName = `Release Family ${runId}`;
  const itemName = `E2E Melk ${runId}`;
  let userId = '';

  test.beforeAll(async () => {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name: 'Release Test' },
    });
    if (error) throw error;
    userId = data.user.id;
  });

  test.afterAll(async () => {
    if (!userId) return;
    await admin.from('families').delete().eq('created_by', userId);
    await admin.auth.admin.deleteUser(userId);
  });

  test('login, family setup, list changes, settings, and logout', async ({ page }) => {
    test.setTimeout(120_000);
    const browserErrors: string[] = [];
    page.on('pageerror', (error) => browserErrors.push(error.message));
    const actions: string[] = [];
    page.on('request', request => {
      if (new URL(request.url()).pathname === '/api/usage' && request.method() === 'POST') {
        actions.push(...request.postDataJSON().events);
      }
    });

    await page.goto('/');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Wachtwoord').fill(password);
    await page.getByRole('button', { name: 'Inloggen' }).click();

    await expect(page.getByRole('heading', { name: 'Familie Setup' })).toBeVisible();
    await page.getByLabel('Familie Naam').fill(familyName);
    await page.getByRole('button', { name: 'Familie Aanmaken' }).click();

    await expect(page).toHaveURL(/\/grocery-list\//, { timeout: 12_000 });

    await expect(page.getByRole('heading', { name: familyName })).toBeVisible();
    // Keep CI independent of live offers and verify a suggested price never
    // becomes a family purchase without explicit entry.
    await page.route('**/api/product?barcode=3428271160068', route => route.fulfill({ json: {
      product: { name: 'Melk', brand: 'Lactel', size: '50 cl', image: null },
      promotions: [{ store: 'Bio-Planet', cents: 148, until: '2026-12-15', conditions: [] }],
      observations: [], unavailable: [],
    } }));
    const scan = page.getByRole('button', { name: 'Scan', exact: true });
    await scan.click();
    await page.getByLabel('Barcode', { exact: true }).fill('3428271160068');
    await page.getByRole('button', { name: 'Product en prijzen zoeken' }).click();
    await expect(page.getByLabel('Productnaam')).toHaveValue('Lactel Melk 50 cl');
    await expect(page.getByLabel(/Totaalprijs/)).toHaveValue('');
    await page.getByLabel(/Totaalprijs/).fill('1,62');
    await page.getByRole('dialog').getByRole('button', { name: 'Toevoegen', exact: true }).click();
    await page.getByRole('button', { name: 'Lactel Melk 50 cl afvinken', exact: true }).click();
    await scan.click();
    await page.getByLabel('Barcode', { exact: true }).fill('3428271160068');
    await expect(page.getByRole('button', { name: /Neem .*1,62 over/ })).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Sluiten' }).click();

    await page.getByPlaceholder('Voeg een item toe...').fill(itemName);
    await page.getByRole('button', { name: `Voeg toe (${itemName})` }).click();
    await expect(page.getByText(itemName, { exact: true })).toBeVisible();

    const toggleResponse = page.waitForResponse((response) => (
      response.request().method() === 'PATCH'
      && /\/api\/grocery-items\/\d+$/.test(new URL(response.url()).pathname)
      && response.ok()
    ));
    await page.getByRole('button', { name: `${itemName} afvinken` }).tap();
    await toggleResponse;
    await expect(page).toHaveURL(/\/grocery-list\//);
    await expect(page.getByRole('button', { name: `${itemName} afvinken ongedaan maken` })).toBeVisible();

    const initialSize = page.viewportSize()!;
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 700 });
      // Stress the fixed panel with large scroll jumps and a transient overscroll offset.
      const panel = page.locator('[data-add-item-panel]');
      const gaps = await panel.evaluate(async el => {
        const spacer = document.createElement('div');
        spacer.style.height = '4000px';
        document.body.append(spacer);
        const viewport = window.visualViewport!;
        const offsets = [];
        try {
          for (const y of [3500, 0, 2800, 0]) {
            scrollTo(0, y);
            Object.defineProperty(viewport, 'offsetTop', { configurable: true, value: y ? 0 : -125 });
            viewport.dispatchEvent(new Event('scroll'));
            await new Promise(requestAnimationFrame);
            offsets.push(innerHeight - el.getBoundingClientRect().bottom);
          }
        } finally {
          Reflect.deleteProperty(viewport, 'offsetTop');
          spacer.remove();
        }
        return offsets;
      });
      expect(gaps.every(gap => Math.abs(gap) <= 1)).toBeTruthy();
    }
    await page.setViewportSize(initialSize);

    // Keepalive requests can outlive the page. Check their payload before reload.
    await expect.poll(() => actions).toEqual(expect.arrayContaining(['app_open', 'item_added', 'item_checked']));
    if (process.env.E2E_PRODUCTION_BUILD) {
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      const familyId = new URL(page.url()).pathname.split('/').pop()!;
      // Simulate an upgrade in a shared browser. Only an unattempted add
      // explicitly owned by this account may be replayed automatically.
      await page.evaluate(({ familyId, userId }) => {
        const entry = {
          type: 'add', familyId, attempts: 0, createdAt: new Date().toISOString(),
          clientMutationId: crypto.randomUUID(),
          payload: { name: 'Oude peren', tempId: -101, addedBy: userId, completed: false },
        };
        localStorage.setItem('grocery-mutation-queue:v1:' + familyId, JSON.stringify([
          entry, { ...entry, clientMutationId: crypto.randomUUID(),
            payload: { ...entry.payload, tempId: -102, name: 'Andere gebruiker', addedBy: crypto.randomUUID() } },
        ]));
      }, { familyId, userId });
      await page.reload();
      await expect(page.getByText('Oude peren', { exact: true })).toBeVisible();
      await expect.poll(async () => {
        const { data } = await admin.from('grocery_items').select('name')
          .eq('family_id', familyId).in('name', ['Oude peren', 'Andere gebruiker']);
        return data;
      }).toEqual([{ name: 'Oude peren' }]);
      await expect(page.getByText(itemName, { exact: true })).toBeVisible();
      await page.context().setOffline(true);
      await page.reload();
      await expect(page.getByText(itemName, { exact: true })).toBeVisible();
      const offlineItem = 'Offline appels';
      await page.getByPlaceholder('Voeg een item toe...').fill(offlineItem);
      await page.getByRole('button', { name: `Voeg toe (${offlineItem})` }).tap();
      await expect(page.getByText(offlineItem, { exact: true })).toBeVisible();
      const synced = page.waitForResponse(response =>
        response.request().method() === 'POST' && response.url().endsWith('/api/grocery-items') && response.ok());
      await page.context().setOffline(false);
      await synced;
      await expect(page.getByText(/Wij synchroniseren je wijzigingen/)).toHaveCount(0);
      await page.reload();
      await expect(page.getByText(offlineItem, { exact: true })).toHaveCount(1);
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 700 });
        const progress = page.getByRole('progressbar').locator('../..');
        await expect(progress).toHaveCSS('background-color', /rgba\(.+, 0\.1\)/);
        const remove = page.getByRole('button', { name: `${offlineItem} verwijderen` });
        await expect(remove).toBeInViewport({ ratio: 1 });
        await remove.tap();
        await page.getByRole('button', { name: 'Ongedaan maken', exact: true }).tap();
        await expect(page.getByText(offlineItem, { exact: true })).toBeVisible();
      }
    }

    await page.getByRole('button', { name: 'Menu openen' }).click();
    await page.getByRole('menuitem', { name: 'Instellingen' }).click();
    await expect(page.getByRole('heading', { name: 'Instellingen' })).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Help Shopy verbeteren' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Gebruiksinzichten' })).toHaveCount(0);
    await page.route('**/api/spar/promotions', route => route.fulfill({ json: [
      { name: 'Koffie', store: 'SPAR', brand: '', size: '250 g', cents: 399, until: '2099-12-31', conditions: [] },
    ] }));
    const finder = page.getByLabel('Winkel zoeken', { exact: true });
    const saveStores = async () => {
      await page.getByRole('button', { name: 'Favorieten opslaan' }).click();
      await expect(page.getByText('Favorieten opgeslagen voor de hele familie.')).toBeVisible();
    };
    const settingsSize = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 640 });
    await finder.fill('8810');
    for (const name of ['SPAR Lichtervelde', 'Proxy Delhaize Lichtervelde']) {
      const star = page.getByRole('button', { name: name + ' toevoegen', exact: true });
      expect(await star.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      await star.tap();
      await expect(page.getByRole('button', { name: name + ' verwijderen' })).toHaveAttribute('aria-pressed', 'true');
    }
    const stores = page.getByRole('region', { name: 'Winkels kiezen' });
    expect(await stores.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await page.setViewportSize(settingsSize);
    await finder.fill('proxy gits');
    await page.getByRole('button', { name: 'Proxy Delhaize Gits toevoegen' }).click();
    await saveStores();
    await page.reload();
    for (const name of ['SPAR Lichtervelde', 'Proxy Delhaize Lichtervelde', 'Proxy Delhaize Gits']) {
      await expect(page.getByRole('button', { name: name + ' verwijderen' })).toBeVisible();
    }
    await finder.fill('onbekendeplaats');
    await expect(page.getByText(/Geen vestiging gevonden/)).toBeVisible();
    const manual = page.getByRole('button', { name: 'Zelf een winkel toevoegen' });
    await manual.click();
    await page.getByLabel('Winkelketen').selectOption('ALDI');
    await page.getByLabel('Gemeente of straat').fill('Gent Markt');
    await page.getByRole('button', { name: 'Vestiging toevoegen' }).click();
    await saveStores();
    await page.reload();
    for (const name of ['Proxy Delhaize Lichtervelde', 'Proxy Delhaize Gits', 'ALDI Gent Markt']) {
      await page.getByRole('button', { name: name + ' verwijderen' }).click();
    }
    await manual.click();
    await page.getByLabel('Winkelketen').selectOption('ALDI');
    await page.getByRole('button', { name: 'Keten toevoegen', exact: true }).click();
    await saveStores();
    await expect(page.getByText('SPAR Lichtervelde', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Terug naar boodschappenlijst' }).click();
    await expect(page.getByRole('button', { name: 'SPAR', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Menu openen' }).click();
    await page.getByRole('menuitem', { name: 'Prijzen', exact: true }).click();
    const storeSelect = page.getByRole('combobox', { name: 'Winkel' });
    await expect(storeSelect.locator('option')).toHaveCount(2);
    await storeSelect.selectOption('spar-lichtervelde');
    await page.getByRole('button', { name: 'Folder' }).click();
    await page.getByLabel('Zoek in de folder').fill('koffie');
    await expect(page.getByText('Koffie 250 g')).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Sluiten' }).click();
    const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' });
    // This family has no Terra access. Keep the receipt flow usable without sending the photo.
    const photo = await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]);
    const picker = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Kasticket toevoegen', exact: true }).click();
    await (await picker).setFiles({
      name: 'ticket.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo, 'base64'),
    });
    await expect(page.getByRole('alert')).toContainText('niet beschikbaar voor je gezin');
    await page.getByRole('button', { name: 'Zelf invullen' }).tap();
    await storeSelect.selectOption('spar-lichtervelde');
    await page.getByRole('button', { name: 'Vandaag', exact: true }).tap();
    await page.getByLabel('Product 1', { exact: true }).fill('Melk');
    await page.getByLabel('Prijs 1 in euro').fill('1,59');
    await page.getByRole('button', { name: 'Regel toevoegen' }).tap();
    await page.getByLabel('Product 2', { exact: true }).fill('Brood');
    await page.getByLabel('Prijs 2 in euro').fill('2,30');
    await expect(page.getByLabel('Aankoopdatum')).toHaveValue(day);
    await page.getByText('Barcode', { exact: true }).first().click();
    await page.getByLabel('Barcode 1').fill('3428271160068');
    const save = page.waitForRequest(req => req.method() === 'POST' && req.url().includes('/api/shopping/'));
    await page.getByRole('button', { name: 'Kasticket bewaren' }).click();
    expect((await save).postDataJSON()).toMatchObject({
      action: 'recordReceipt', store: 'spar-lichtervelde', day, totalCents: 389, listId: null, lines: [
        { name: 'Melk', cents: 159, barcode: '3428271160068', discounted: false },
        { name: 'Brood', cents: 230, barcode: null, discounted: false },
      ],
    });
    await expect(page.getByText('Opgeslagen')).toBeVisible();
    const next = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Volgend kasticket' }).click();
    await (await next).setFiles({ name: 'next.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo, 'base64') });
    await page.getByRole('button', { name: 'Zelf invullen' }).tap();
    await storeSelect.selectOption('ALDI');
    await page.getByLabel('Aankoopdatum').fill('2025-01-12');
    await page.getByLabel('Product 1', { exact: true }).fill('Appels');
    await page.getByLabel('Prijs 1 in euro').fill('3,50');
    // A reduced viewport models a phone with the keyboard open.
    const originalSize = page.viewportSize()!;
    const receipt = page.getByRole('dialog');
    const firstProduct = receipt.getByLabel('Product 1', { exact: true });
    await firstProduct.tap();
    await firstProduct.evaluate(el => el.scrollIntoView({ block: 'center' }));
    await page.setViewportSize({ width: 320, height: 310 });
    await expect(firstProduct).toBeInViewport({ ratio: 1 });
    await receipt.getByRole('button', { name: 'Regel toevoegen' }).tap();
    const product = receipt.getByLabel('Product 2', { exact: true });
    await product.fill('Volkorenmeergranenbrood met zonnebloempitten');
    await receipt.getByRole('button', { name: 'Controleer regel 2' }).tap();
    await expect(product).toBeInViewport({ ratio: 1 });
    await expect(receipt.getByLabel('Prijs 2 in euro')).toBeInViewport({ ratio: 1 });
    expect(await receipt.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    const rowToggle = receipt.getByLabel('Regel 2 bewaren');
    expect(await rowToggle.evaluate(el => el.closest('label')!.getBoundingClientRect().width)).toBeGreaterThanOrEqual(44);
    await rowToggle.uncheck();
    await expect(receipt.getByRole('button', { name: 'Controleer regel 2' })).toHaveCount(0);
    await page.setViewportSize(originalSize);
    await page.getByRole('dialog').getByRole('button', { name: 'Sluiten' }).click();
    await scan.click();
    await page.getByLabel('Barcode', { exact: true }).fill('3428271160068');
    await expect(page.getByText('SPAR Lichtervelde')).toBeVisible();
    await expect(page.getByLabel(/Totaalprijs/)).toHaveValue('');
    await page.getByRole('button', { name: 'Prijs overnemen van SPAR Lichtervelde' }).click();
    await expect(page.getByLabel(/Totaalprijs/)).toHaveValue('1,59');
    await page.getByRole('dialog').getByRole('button', { name: 'Sluiten' }).click();
    await page.getByRole('button', { name: 'Menu openen' }).click();
    await page.getByRole('menuitem', { name: 'Instellingen' }).click();
    await page.getByRole('button', { name: 'Uitloggen' }).click();
    await expect(page.getByRole('button', { name: 'Inloggen' })).toBeVisible();
    expect(await page.evaluate(() => Object.keys(localStorage)
      .filter(key => /^(family-snapshot|grocery-items-cache|shopping-lists):/.test(key)))).toEqual([]);

    expect(browserErrors).toEqual([]);
  });
});
