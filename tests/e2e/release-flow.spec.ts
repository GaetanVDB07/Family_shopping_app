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
    await page.route('**/api/spar/stores', route => route.fulfill({ json: [
      'spar-aalter', 'spar-gent-leeuwstraat', 'spar-gent-joremaaie', 'spar-mechelen-lamot',
    ] }));
    await page.route('**/api/spar/promotions', route => route.fulfill({ json: [
      { name: 'Koffie', store: 'SPAR', brand: '', size: '250 g', cents: 399, until: '2099-12-31', conditions: [] },
    ] }));
    for (const name of ['SPAR', 'ALDI']) {
      await page.getByRole('button', { name, exact: true }).click();
    }
    const finder = page.getByLabel(/Vestiging zoeken/);
    await finder.fill('Gent');
    await expect(page.getByRole('button', { name: /^SPAR Gent/ })).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'SPAR Aalter' })).toHaveCount(0);
    await finder.fill('aal');
    await page.getByRole('button', { name: 'SPAR Aalter' }).click();
    await page.getByRole('button', { name: 'Favorieten opslaan' }).click();
    await expect(page.getByText('Favorieten opgeslagen voor de hele familie.')).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'SPAR', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'ALDI', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Lidl', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByText('SPAR Aalter', { exact: true })).toBeVisible();
    await page.getByRole('region', { name: 'Vestiging' }).getByRole('button', { name: 'Wijzigen' }).click();
    await page.getByLabel('Andere vestiging zoeken').fill('onbekendeplaats');
    await expect(page.getByText(/Geen vestiging gevonden/)).toBeVisible();
    await page.getByRole('region', { name: 'Vestiging' }).getByRole('button', { name: 'Annuleren' }).click();
    await expect(page.getByText('SPAR Aalter', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Terug naar boodschappenlijst' }).click();
    await expect(page.getByRole('button', { name: 'SPAR', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Menu openen' }).click();
    await page.getByRole('menuitem', { name: 'Prijzen', exact: true }).click();
    const storeSelect = page.getByRole('combobox', { name: 'Winkel' });
    await expect(storeSelect.locator('option')).toHaveCount(2);
    await storeSelect.selectOption('spar-aalter');
    await page.getByRole('button', { name: 'Folder' }).click();
    await page.getByLabel('Zoek in de folder').fill('koffie');
    await expect(page.getByText('Koffie 250 g')).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Sluiten' }).click();
    const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' });
    // Simulate a rotated, low contrast phone photo with a cast shadow and slight defocus.
    const photo = await page.evaluate(date => {
      const canvas = document.createElement('canvas');
      canvas.width = 900; canvas.height = 600;
      const ctx = canvas.getContext('2d')!;
      const paper = ctx.createLinearGradient(0, 0, 900, 0);
      paper.addColorStop(0, '#797979'); paper.addColorStop(.55, '#bdbdbd'); paper.addColorStop(1, '#ebebeb');
      ctx.fillStyle = paper; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.translate(450, 300);
      ctx.rotate(12 * Math.PI / 180);
      ctx.filter = 'blur(1.3px)';
      ctx.fillStyle = '#373737'; ctx.font = '42px Arial';
      ctx.fillText('SPAR', -305, -150);
      ctx.fillText(date.split('-').reverse().join('/'), -305, -80);
      for (const [i, name] of ['Melk', 'Brood', 'Totaal'].entries()) {
        ctx.fillText(name, -305, i * 70);
        ctx.fillText(['1,59', '2,30', '3,89'][i], 185, i * 70);
      }
      return canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
    }, day);
    const picker = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Kasticket toevoegen', exact: true }).click();
    await (await picker).setFiles({
      name: 'ticket.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(photo, 'base64'),
    });
    await expect(page.getByLabel('Product 1', { exact: true })).toHaveValue(/Melk/i, { timeout: 20000 });
    await expect(page.getByLabel('Product 2', { exact: true })).toHaveValue(/Brood/i);
    await expect(page.getByLabel('Prijs 1 in euro')).toHaveValue('1,59');
    await expect(page.getByLabel('Prijs 2 in euro')).toHaveValue('2,30');
    await expect(page.getByLabel('Aankoopdatum')).toHaveValue(day);
    await expect(storeSelect).toHaveValue('spar-aalter');
    await page.getByText('Barcode', { exact: true }).first().click();
    await page.getByLabel('Barcode 1').fill('3428271160068');
    const save = page.waitForRequest(req => req.method() === 'POST' && req.url().includes('/api/shopping/'));
    await page.getByRole('button', { name: 'Kasticket bewaren' }).click();
    expect((await save).postDataJSON()).toMatchObject({
      action: 'recordReceipt', store: 'spar-aalter', day, totalCents: 389, listId: null, lines: [
        { name: 'Melk', cents: 159, barcode: '3428271160068', discounted: false },
        { name: 'Brood', cents: 230, barcode: null, discounted: false },
      ],
    });
    await expect(page.getByText('Opgeslagen')).toBeVisible();
    const next = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Volgend kasticket' }).click();
    const sideways = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 530; canvas.height = 730;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#333333'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.translate(265, 365); ctx.rotate(Math.PI / 2);
      ctx.fillStyle = 'white'; ctx.fillRect(-340, -240, 680, 480);
      ctx.font = '40px monospace'; ctx.fillStyle = '#333333';
      ctx.fillText('ALDI', -270, -145);
      ctx.fillText('12/01/2025', -270, -75);
      ctx.fillText('Appels     3,50', -270, 15);
      ctx.fillText('Totaal     3,50', -270, 85);
      return canvas.toDataURL().split(',')[1];
    });
    await (await next).setFiles({ name: 'sideways.png', mimeType: 'image/png', buffer: Buffer.from(sideways, 'base64') });
    await expect(page.getByLabel('Product 1', { exact: true })).toHaveValue(/Appels/i, { timeout: 20000 });
    await expect(page.getByLabel('Prijs 1 in euro')).toHaveValue('3,50');
    await expect(storeSelect).toHaveValue('ALDI');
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
    await expect(page.getByText('SPAR Aalter')).toBeVisible();
    await expect(page.getByLabel(/Totaalprijs/)).toHaveValue('');
    await page.getByRole('button', { name: 'Prijs overnemen van SPAR Aalter' }).click();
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
