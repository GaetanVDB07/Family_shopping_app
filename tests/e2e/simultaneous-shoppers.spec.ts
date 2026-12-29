import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { admin, assertLocal, createShopper } from './local';

test('simultaneous shoppers see every write and resolve conflicting edits', async ({ request, baseURL }, info) => {
  test.setTimeout(120_000);
  assertLocal(baseURL);
  const shoppers: Awaited<ReturnType<typeof createShopper>>[] = [];
  const users: string[] = [];
  const times: number[] = [];
  const count = Number(process.env.E2E_SHOPPERS ?? 6);
  if (!Number.isInteger(count) || count < 2 || count > 20) throw new Error('Use 2 to 20 local shoppers');
  try {
    for (let i = 0; i < count; i++) {
      const shopper = await createShopper();
      users.push(shopper.id);
      shoppers.push(shopper);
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
