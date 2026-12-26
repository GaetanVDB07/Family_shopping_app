import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY } = process.env;
const local = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/;
if (!SUPABASE_URL || !local.test(SUPABASE_URL) || !SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_ANON_KEY) {
  throw new Error('The shopping load test requires local Supabase.');
}
const auth = { persistSession: false, autoRefreshToken: false };
const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth });

test('simultaneous shoppers see every write and resolve conflicting edits', async ({ request, baseURL }, info) => {
  test.setTimeout(120_000);
  if (!baseURL || !local.test(baseURL)) throw new Error('A local test server is required.');
  const shoppers: { id: string; headers: { Authorization: string } }[] = [];
  const users: string[] = [];
  const times: number[] = [];
  const count = Number(process.env.E2E_SHOPPERS ?? 6);
  if (!Number.isInteger(count) || count < 2 || count > 20) throw new Error('Use 2 to 20 local shoppers');
  try {
    for (let i = 0; i < count; i++) {
      const email = 'load-' + randomUUID() + '@example.invalid';
      const password = randomUUID();
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (error) throw error;
      users.push(data.user.id);
      const client = createClient(SUPABASE_URL!, SUPABASE_ANON_KEY!, { auth });
      const login = await client.auth.signInWithPassword({ email, password });
      if (login.error) throw login.error;
      shoppers.push({ id: data.user.id, headers: { Authorization: 'Bearer ' + login.data.session.access_token } });
    }
    const creation = await request.post('/api/families', { headers: shoppers[0].headers, data: { name: 'Samen' } });
    expect(creation.status()).toBe(201);
    const { family: { id: familyId, code } } = await creation.json();
    await Promise.all(shoppers.slice(1).map(async ({ headers }) => {
      expect((await request.post('/api/families/join', { headers, data: { code } })).status()).toBe(200);
    }));
    for (let round = 0; round < 3; round++) {
      await Promise.all(shoppers.map(async ({ headers }, i) => {
        const start = performance.now();
        const response = await request.post('/api/grocery-items', { headers, data: {
          familyId, name: 'Appels ' + round + '-' + i, clientMutationId: randomUUID(),
        } });
        times.push(performance.now() - start);
        expect(response.status()).toBe(201);
      }));
    }
    const copies = await Promise.all(shoppers.map(async ({ headers }) => {
      const list = await request.get('/api/grocery-items/' + familyId, { headers });
      expect(list.ok()).toBe(true);
      return (await list.json() as { id: number; sortOrder: number }[]);
    }));
    expect(new Set(copies[0].map(row => row.sortOrder)).size).toBe(count * 3);
    for (const items of copies) expect(items.map(row => row.id)).toEqual(copies[0].map(row => row.id));
    const patch = await Promise.all(shoppers.map(({ headers }, i) => request.patch('/api/grocery-items/' + copies[0][0].id,
      { headers, data: { familyId, quantity: String(i + 1), expected: { quantity: null, archivedAt: null } } })));
    expect(patch.map(r => r.status()).sort()).toEqual([200, ...Array(count - 1).fill(409)]);
    times.sort((a, b) => a - b);
    const report = { shoppers: count, writes: times.length, p95Ms: Math.round(times[Math.ceil(times.length * 0.95) - 1]) };
    await info.attach('concurrent-writes', { body: JSON.stringify(report), contentType: 'application/json' });
    console.log('Local concurrent writes', report);
    if (process.env.E2E_MAX_WRITE_P95_MS) expect(report.p95Ms).toBeLessThan(Number(process.env.E2E_MAX_WRITE_P95_MS));
  } finally {
    if (users.length) await admin.from('families').delete().eq('created_by', users[0]);
    await Promise.all(users.map(id => admin.auth.admin.deleteUser(id)));
  }
});
