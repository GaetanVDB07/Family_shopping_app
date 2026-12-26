import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY } = process.env;
const loopback = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/;
if (!SUPABASE_URL || !loopback.test(SUPABASE_URL) || !SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_ANON_KEY) {
  throw new Error('Mobile regression tests require local Supabase.');
}
const auth = { persistSession: false, autoRefreshToken: false };
const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth });
const fontStyles = [400, 500, 600, 700].map(weight => {
  const data = readFileSync(`node_modules/@fontsource/inter/files/inter-latin-${weight}-normal.woff2`, 'base64');
  return `@font-face { font-family: Fixture; font-weight: ${weight}; src: url(data:font/woff2;base64,${data}); }`;
}).join('\n');

async function checkAccessibility(page: Page, screen: string) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect.soft(violations.flatMap(rule => rule.nodes.map(node => ({
    id: rule.id, target: node.target, details: node.failureSummary,
  }))), screen).toEqual([]);
  expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), screen)
    .toBe(page.viewportSize()!.width);
}

// Each viewport creates its own account, family and uniquely named snapshot.
// Let the next free worker pick up either case without waiting for the other.
test.describe.configure({ mode: 'parallel' });
test.use({ timezoneId: 'Europe/Brussels', locale: 'nl-BE', deviceScaleFactor: 1 });

for (const [theme, width] of [['light', 320], ['dark', 390]] as const) {
  test(`accessible mobile shopping at ${width}px in ${theme} mode`, async ({ page, request, baseURL }, info) => {
    test.setTimeout(75_000);
    if (!baseURL || !loopback.test(baseURL)) throw new Error('A local test server is required.');
    await page.setViewportSize({ width, height: 740 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(value => localStorage.setItem('theme', value), theme);
    // Exercise the same path as a mobile browser that offers no native prompt.
    await page.addInitScript(() => window.addEventListener('beforeinstallprompt', event => {
      event.preventDefault();
      event.stopImmediatePropagation();
    }));
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Inloggen' })).toBeVisible();
    await expect(page.locator('html')).toHaveClass(new RegExp(theme));
    await checkAccessibility(page, 'Sign in');
    if (process.env.E2E_PRODUCTION_BUILD) {
      await page.evaluate(async () => { await navigator.serviceWorker.ready; });
      const manifestUrl = await page.locator('link[rel=manifest]').evaluate((link: HTMLLinkElement) => link.href);
      const manifest = await (await page.request.get(manifestUrl)).json();
      expect(manifest).toMatchObject({
        start_url: '/', scope: '/', display: 'standalone',
        icons: [
          { sizes: '192x192', type: 'image/png', purpose: 'any' },
          { sizes: '512x512', type: 'image/png', purpose: 'any' },
          { sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      });
      const icons = await page.evaluate(async manifest => {
        const paths = [...manifest.icons.map((icon: { src: string }) => icon.src),
          document.querySelector<HTMLLinkElement>('link[rel=apple-touch-icon]')!.href];
        return Promise.all(paths.map(async path => {
          const cached = await caches.match(path);
          if (!cached) throw new Error('Missing offline icon ' + path);
          const image = await createImageBitmap(await cached.blob());
          return [image.width, image.height];
        }));
      }, manifest);
      expect(icons).toEqual([[192, 192], [512, 512], [512, 512], [180, 180]]);
    }

    const email = `visual-${randomUUID()}@example.invalid`;
    const password = randomUUID();
    const { data: created, error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: { name: 'Sam' },
    });
    if (error) throw error;
    const userId = created.user.id;
    try {
      const client = createClient(SUPABASE_URL!, SUPABASE_ANON_KEY!, { auth });
      const login = await client.auth.signInWithPassword({ email, password });
      if (login.error) throw login.error;
      const family = await request.post('/api/families', {
        headers: { Authorization: `Bearer ${login.data.session.access_token}` },
        data: { name: 'Familie De Smet' },
      });
      expect(family.status()).toBe(201);
      const row = {
        family_id: (await family.json()).family.id, completed: false,
        added_by: userId, added_by_name: 'Sam', added_at: '2024-01-02T10:00:00Z',
      };
      const { error: insertError } = await admin.from('grocery_items').insert([
        { ...row, name: 'Peren', quantity: '3', unit: 'stuks', sort_order: 0 },
        { ...row, name: 'Volkorenmeergranenbrood', sort_order: 1 },
        { ...row, name: 'Melk', completed: true, completed_at: row.added_at, sort_order: 2 },
      ]);
      if (insertError) throw insertError;

      await page.getByLabel('Email').fill(email);
      await page.getByLabel('Wachtwoord', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Inloggen' }).tap();
      await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
      const remove = page.getByRole('button', { name: 'Volkorenmeergranenbrood verwijderen' });
      await expect(remove).toBeInViewport({ ratio: 1 });
      await checkAccessibility(page, 'Shopping list');

      // Keep the native rendering for review. The comparison uses the same
      // font metrics on every OS and omits OS-specific glyph antialiasing.
      const scene = `list-${theme}-${width}`;
      await info.attach(scene, { body: await page.screenshot(), contentType: 'image/png' });
      const style = await page.addStyleTag({ content: `${fontStyles}
        body, input, button, textarea { font-family: Fixture; -webkit-text-fill-color: transparent; }
        ::placeholder { -webkit-text-fill-color: transparent; }` });
      await page.evaluate(async () => { await document.fonts.ready; });
      info.snapshotSuffix = '';
      await expect(page).toHaveScreenshot(scene + '.png', {
        animations: 'disabled', maxDiffPixelRatio: 0.002, scale: 'css',
      });
      await style.evaluate(node => { node.parentNode?.removeChild(node); });

      const menu = page.getByRole('button', { name: 'Menu openen' });
      await menu.tap();
      await page.getByRole('menuitem', { name: 'Installeer Shopy' }).tap();
      const help = page.getByRole('dialog', { name: 'Installeer Shopy' });
      await expect(help.getByRole('button', { name: 'Link kopiëren' })).toBeInViewport({ ratio: 1 });
      expect(await help.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      await checkAccessibility(page, 'Installation instructions');
      await help.getByRole('button', { name: 'Sluiten' }).tap();
      await expect(help).toHaveCount(0);
      await expect(menu).toBeFocused();

      const search = page.getByRole('button', { name: 'Zoeken', exact: true });
      await search.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('textbox', { name: 'Zoek in boodschappenlijst' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(search).toBeFocused();
      await page.getByRole('textbox', { name: 'Voeg een item toe' }).fill('Yoghurt');
      await page.getByRole('button', { name: 'Meer details' }).tap();
      await checkAccessibility(page, 'Expanded add form');
      const inputs = page.locator('form input:visible');
      const tooSmall = await inputs.evaluateAll(fields => fields
        .filter(field => parseFloat(getComputedStyle(field).fontSize) < 16)
        .map(field => field.getAttribute('aria-label')));
      expect(tooSmall, 'Mobile input text should stay readable on focus').toEqual([]);
    } finally {
      await admin.from('families').delete().eq('created_by', userId);
      await admin.auth.admin.deleteUser(userId);
    }
  });
}
