import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { expect, test } from '@playwright/test';
import { admin, assertLocal, createShopper } from './local';

test('lists isolate bulk operations and preserve family purchase history', async ({ request, baseURL }) => {
  assertLocal(baseURL);
  test.setTimeout(90_000);
  const users: string[] = [];
  async function shopper() {
    const { id, headers } = await createShopper();
    users.push(id);
    return async (method: string, path: string, data?: object, status = 200) => {
      const result = await request.fetch('/api/' + path, { method, headers, data });
      expect(result.status(), method + ' ' + path).toBe(status);
      return status === 204 ? undefined : result.json();
    };
  }
  try {
    const owner = await shopper();
    const member = await shopper();
    const { family: { id: familyId, code } } = await owner('POST', 'families', { name: 'Samen' }, 201);
    const { family: other } = await owner('POST', 'families', { name: 'Anders' }, 201);
    await owner('POST', 'usage', { events: ['item_added'], familyId }, 400);
    await member('POST', 'usage', { events: ['item_added'] }, 204);
    const shopping = 'shopping/' + familyId;
    const read = () => owner('GET', shopping);
    const write = (data: object) => owner('POST', shopping, data);
    await member('GET', shopping, undefined, 403);
    await member('POST', shopping + '/prices', { barcode: '12345678' }, 403);
    await member('POST', shopping, { action: 'createList', name: 'Geen toegang' }, 403);
    await member('POST', 'families/join', { code });
    const prefs = { action: 'preferences', color: 'blue', icon: 'star', budgetCents: 40000 };
    const favorites = { action: 'favoriteStores', stores: ['SPAR', 'ALDI'] };
    expect((await read()).favoriteStores).toEqual([]);
    await member('POST', shopping, favorites, 403);
    await owner('POST', shopping, { ...favorites, stores: ['Unknown'] }, 400);
    expect((await write({ ...favorites, expectedStoreKeys: [] })).favoriteStores).toEqual(favorites.stores);
    await owner('POST', shopping, { ...favorites, stores: ['Delhaize'], branches: ['Delhaize:be-10044899'], expectedStoreKeys: [] }, 409);
    expect((await write({ ...favorites, expectedStoreKeys: ['ALDI', 'SPAR'] })).favoriteStores).toEqual(favorites.stores);
    expect((await member('GET', shopping)).favoriteStores).toEqual(favorites.stores);
    expect((await owner('GET', 'shopping/' + other.id)).favoriteStores).toEqual([]);
    const branch = { ...favorites, sparStore: 'spar-aalter' };
    const price = { action: 'recordStorePrice', store: branch.sparStore, name: 'Melk 1l', barcode: '12345678',
      day: '2025-01-15', cents: 159, source: 'shelf', discounted: false };
    await member('POST', shopping, branch, 403);
    await write(branch);
    await member('POST', shopping, price);
    const prices = (await write(price)).storePrices;
    expect(prices).toHaveLength(1);
    expect(prices[0]).toMatchObject({ day: price.day, cents: price.cents, store: price.store });
    expect((await read()).purchases).toEqual([]);
    await owner('POST', 'shopping/' + other.id, branch);
    expect((await owner('GET', 'shopping/' + other.id)).storePrices).toEqual([]);
    await owner('POST', 'shopping/' + other.id, { action: 'removeStorePrice', id: prices[0].id });
    const multiple = { ...favorites, branches: ['spar-aalter', 'spar-gent', 'ALDI:gent', 'ALDI:markt'] };
    await member('POST', shopping, multiple, 403);
    await write(multiple);
    await owner('POST', shopping, branch, 409); // A legacy client cannot silently replace multiple branches.
    await member('POST', shopping, { ...price, store: 'ALDI' }, 409);
    for (const store of ['ALDI:gent', 'spar-gent']) {
      await member('POST', shopping, { ...price, store, cents: 245, source: 'receipt' });
      const result = await member('POST', shopping + '/prices', { store, search: '' });
      expect(result.prices).toMatchObject([{ store, cents: 245 }]);
    }
    expect((await read()).storePrices).toHaveLength(3);
    await write({ ...favorites, branches: ['spar-aalter'] });
    expect((await read()).storePrices).toEqual(prices);
    expect((await write(multiple)).storePrices).toHaveLength(3);
    await write({ ...favorites, branches: ['spar-aalter'] });
    expect((await write({ ...branch, sparStore: 'spar-test' })).storePrices).toEqual([]);
    await member('POST', shopping, price, 409);
    expect((await write(branch)).storePrices).toEqual(prices);
    expect((await write({ action: 'removeStorePrice', id: prices[0].id })).storePrices).toEqual([]);
    await member('POST', shopping, { ...price, store: 'Lidl' }, 409);
    await member('POST', shopping, { ...price, store: 'SPAR' }, 409);
    const receipt = { action: 'recordReceipt', store: 'ALDI', day: price.day, lines: [
      { name: 'Melk 1l', barcode: price.barcode, cents: 159, discounted: false },
      { name: 'Kaas', barcode: null, cents: 253, discounted: true },
    ] };
    await member('POST', shopping, { ...receipt, lines: [...receipt.lines, { ...receipt.lines[0], cents: -1 }] }, 400);
    await member('POST', shopping, { ...receipt, store: 'spar-test' }, 409);
    expect((await read()).storePrices).toEqual([]);
    await member('POST', shopping, receipt);
    const batch = await write(receipt);
    expect(batch.storePrices).toHaveLength(2);
    expect(batch.purchases).toEqual([]);
    expect(batch.storePrices).toContainEqual(expect.objectContaining({ name: 'Kaas', source: 'receipt', discounted: true }));
    expect((await owner('GET', 'shopping/' + other.id)).storePrices).toEqual([]);
    for (const line of batch.storePrices) await write({ action: 'removeStorePrice', id: line.id });
    expect((await read()).storePrices).toEqual(batch.storePrices);
    await member('POST', shopping, { ...price, store: 'ALDI' });
    expect((await read()).storePrices).toHaveLength(3);
    // A busy store cannot evict other stores. Search and paging also reach older
    // prices at the same store, including a regular price behind many discounts.
    await write({ ...price, name: 'Oude melk' });
    for (let batch = 0; batch < 3; batch++) {
      await write({ ...receipt, store: branch.sparStore, day: '2025-01-16',
        lines: Array.from({ length: 100 }, (_, i) => ({
          name: 'Actie ' + (batch * 100 + i), barcode: price.barcode, discounted: true, cents: 100,
        })),
      });
    }
    const snapshot = (await read()).storePrices;
    expect(snapshot.some((entry: { store: string }) => entry.store === 'ALDI')).toBe(true);
    const history = (data: object) => member('POST', shopping + '/prices', data);
    const scope = { store: branch.sparStore, search: '' };
    const ids = new Set<string>();
    let before = null;
    do {
      const page = await history({ ...scope, before });
      if (!before) expect(snapshot.filter((entry: { store: string }) => entry.store === scope.store)).toEqual(page.prices);
      for (const row of page.prices) {
        expect(ids.has(row.id)).toBe(false);
        ids.add(row.id);
      }
      before = page.next;
    } while (before);
    expect(ids.size).toBe(301);
    expect((await history({ ...scope, search: 'OUDE MELK' })).prices).toHaveLength(1);
    const barcode = '0000' + price.barcode;
    expect((await history({ barcode })).prices).toContainEqual(
      expect.objectContaining({ name: 'Oude melk', discounted: false, cents: 159 }));
    expect((await owner('POST', 'shopping/' + other.id + '/prices', { barcode })).prices).toEqual([]);
    expect((await write({ action: 'favoriteStores', stores: ['Lidl'] })).storePrices).toEqual([]);
    expect((await history(scope)).prices).toEqual([]);
    expect((await history({ barcode })).prices).toEqual([]);
    expect((await write(branch)).storePrices).toHaveLength(33);
    await member('POST', shopping, prefs, 403);
    expect(await write(prefs)).toMatchObject({ color: 'blue', icon: 'star', budgetCents: 40000, favoriteStores: favorites.stores });
    expect(await write({ ...favorites, stores: [] })).toMatchObject({
      color: 'blue', icon: 'star', budgetCents: 40000, favoriteStores: [],
    });
    const { lists } = await write({ action: 'createList', name: 'Markt' });
    await owner('POST', shopping, { action: 'createList', name: ' Boodschappen ' }, 400);
    const listId = lists[0].id;
    await owner('POST', shopping, { action: 'createList', name: ' markt ' }, 409);
    await owner('POST', 'grocery-items', { familyId: other.id, listId, name: 'Peer' }, 404);

    const main = await member('POST', 'grocery-items', { familyId, name: 'Melk', priceCents: 99 }, 201);
    expect(main.listId).toBeNull();
    const fruit = { familyId, listId, name: 'Peer', quantity: '2', priceCents: 199, barcode: '12345670' };
    const pear = await owner('POST', 'grocery-items', fruit, 201);
    expect(pear).toMatchObject(fruit);
    await owner('PATCH', 'grocery-items/reorder', { familyId, listId, orderedIds: [main.id] }, 400);
    const result = await member('PATCH', 'grocery-items/reorder', { familyId, listId, orderedIds: [pear.id] });
    expect(result.items).toHaveLength(2);
    const subscription = { action: 'subscribe', itemId: pear.id };
    await owner('POST', 'shopping/' + other.id, subscription, 404);
    const { recurring } = await write(subscription);
    expect(recurring[0]).toMatchObject({ name: 'Peer', listId, quantity: '2', priceCents: 199, barcode: fruit.barcode });
    expect((await write(subscription)).recurring).toHaveLength(1);
    expect((await write({ action: 'added', id: recurring[0].id })).recurring[0].lastAddedAt).toBeTruthy();
    expect((await write({ action: 'unsubscribe', id: recurring[0].id })).recurring).toEqual([]);

    await member('PATCH', 'grocery-items/mark-all-completed/' + familyId, { listId });
    expect((await read()).purchases).toMatchObject([{ name: 'Peer', listId, priceCents: 199 }]);
    await owner('PATCH', 'grocery-items/mark-all-pending/' + familyId + '?listId=' + listId);
    expect((await read()).purchases).toEqual([]);
    const patch = (data: object) => member('PATCH', 'grocery-items/' + pear.id, { familyId, ...data });
    await patch({ completed: true });
    await patch({ priceCents: 220 });
    expect((await read()).purchases).toMatchObject([{ priceCents: 220 }]);
    await patch({ completed: false });
    expect((await read()).purchases).toEqual([]);
    await patch({ completed: true });
    await owner('DELETE', 'grocery-items/delete-all/' + familyId + '?listId=' + listId);
    const remaining = await member('GET', 'grocery-items/' + familyId);
    expect(remaining).toMatchObject([{ id: main.id, completed: false }]);
    await patch({ completed: false });
    await patch({ completed: true, priceCents: 250 });
    expect((await read()).purchases).toMatchObject([
      { priceCents: 250, barcode: fruit.barcode, quantity: '2', listId },
      { priceCents: 220, barcode: fruit.barcode, quantity: '2', listId },
    ]);
    await owner('DELETE', 'grocery-items/' + pear.id + '?familyId=' + familyId);
    await patch({ completed: false });
    expect((await read()).purchases).toHaveLength(2);
    expect((await owner('GET', 'shopping/' + other.id)).purchases).toEqual([]);

    // A real checkout and a simultaneous second import must count once.
    await write(favorites);
    const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' });
    await member('PATCH', 'grocery-items/' + main.id, { familyId, completed: true });
    const bread = await member('POST', 'grocery-items', { familyId, name: 'Brood' }, 201);
    const priorPurchases = (await read()).purchases;
    const paid = { ...receipt, day, totalCents: 501, listId: null, lines: [
      { name: 'MELK VOL 1L', cents: 159, quantity: 2, matchId: main.id, discounted: false, barcode: null },
      { name: 'Brood', cents: 205, quantity: 1, matchId: bread.id, discounted: true, barcode: null },
    ] };
    await owner('POST', shopping, { ...paid, listId }, 409);
    // A rename between the photo and checkout must roll back the entire import.
    const stale = { name: 'Ander brood', unit: null, quantity: null, barcode: null };
    await owner('POST', shopping, { ...paid, lines: [paid.lines[0], { ...paid.lines[1], expectedItem: stale }] }, 409);
    expect(await owner('GET', 'grocery-items/' + familyId)).toContainEqual(expect.objectContaining({ id: bread.id, completed: false }));
    expect((await read()).receipts).toHaveLength(0);
    const both = await Promise.all([write(paid), member('POST', shopping, { ...paid, lines: [...paid.lines].reverse() })]);
    expect(both.filter(data => data.duplicateReceipt)).toHaveLength(1);
    const after = await read();
    expect(after.receipts).toEqual([{ id: expect.any(String), revision: 0, day, store: 'ALDI', totalCents: 501 }]);
    expect(after.purchases).toEqual(priorPurchases.filter((p: { listId: string | null }) => p.listId !== null));
    expect(after.aliases).toContainEqual(expect.objectContaining({ store: 'ALDI', label: 'melk vol 1l', product: 'Melk' }));
    expect(after.priceHints).toContainEqual(expect.objectContaining({ name: 'MELK VOL 1L', cents: 159 }));
    expect(after.priceHints.some((p: { discounted: boolean }) => p.discounted)).toBe(false);
    expect((await owner('GET', 'grocery-items/' + familyId))).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: bread.id, completed: true, priceCents: 205 }),
      expect.objectContaining({ id: main.id, completed: true, priceCents: 318 }),
    ]));
    expect((await owner('GET', 'shopping/' + other.id)).receipts).toEqual([]);
    // A scan may spell a label differently or omit a line. No prices or expenses
    // should change before a second purchase is explicitly confirmed.
    const changed = { ...paid, lines: [{ name: 'MELK V0L', cents: 501, barcode: null, discounted: false }] };
    const warning = await write(changed);
    expect(warning.receiptConflict).toEqual({ count: 1, exact: false });
    expect(warning.receipts).toEqual(after.receipts);
    expect(warning.storePrices).toEqual(after.storePrices);
    const identical = { ...paid, lines: paid.lines.map(line => ({ ...line, matchId: null })) };
    expect((await write(identical)).receiptConflict).toEqual({ count: 1, exact: true });
    const another = { ...identical, confirmedReceiptCount: 1 };
    const confirmed = await Promise.all([write(another), member('POST', shopping, another)]);
    expect(confirmed.filter(result => result.duplicateReceipt)).toHaveLength(1);
    expect((await write(another)).receiptConflict).toEqual({ count: 2, exact: true });
    expect((await read()).receipts).toHaveLength(2);
    const reopen = await member('PATCH', 'grocery-items/' + main.id, { familyId, completed: false });
    expect(reopen.priceCents).toBeNull();
    await member('PATCH', 'grocery-items/' + main.id, { familyId, completed: true });
    expect((await read()).purchases).toEqual(after.purchases);
    const fresh = await member('POST', 'grocery-items', { familyId, name: 'Eieren' }, 201);
    const old = { ...paid, day: '2025-01-02', totalCents: 299,
      lines: [{ name: 'Eieren', cents: 299, discounted: false, barcode: null }] };
    await owner('POST', shopping, { ...old, lines: [{ ...old.lines[0], matchId: fresh.id }] }, 409);
    expect((await write(old)).storePrices).toContainEqual(expect.objectContaining({ name: 'Eieren', day: old.day }));
    expect(await owner('GET', 'grocery-items/' + familyId)).toContainEqual(expect.objectContaining({ id: fresh.id, completed: false }));
    const tomatoes = { name: 'Tomaten', barcode: null, discounted: false, cents: 165 };
    const weighed = await write({ ...receipt, day, lines: [tomatoes, { ...tomatoes, cents: 201 }] });
    expect(weighed.storePrices.filter((row: { name: string }) => row.name === 'Tomaten')).toHaveLength(2);
    expect(weighed.priceHints).not.toContainEqual(expect.objectContaining({ name: 'Tomaten' }));
    const corrected = await write({ ...receipt, day, lines: [{ ...tomatoes, cents: 190 }] });
    expect(corrected.priceHints).toContainEqual(expect.objectContaining({ name: 'Tomaten', cents: 190 }));

    // Two old receipts overlap on just one product. Neither new shelf prices nor
    // an older receipt imported late should displace the most recent paid prices.
    const coffee = { name: 'Koffie', barcode: '98765430', cents: 505, discounted: false };
    const tea = { name: 'Thee', barcode: null, cents: 215, discounted: false };
    const weekOne = { ...receipt, day: '2024-01-03', lines: [coffee, tea], totalCents: 720 };
    await write(weekOne);
    await write({ ...weekOne, day: '2024-01-10', lines: [{ ...coffee, cents: 535 }], totalCents: 535 });
    await write({ ...weekOne, day: '2023-12-20', lines: [{ ...coffee, cents: 480 }], totalCents: 480 });
    for (let i = 0; i < 7; i++) await write({ ...price, ...coffee, store: 'ALDI', day, cents: 600 + i });
    const hints = (await read()).priceHints;
    expect(hints.filter((row: { name: string }) => row.name === coffee.name)).toEqual([
      expect.objectContaining({ day: '2024-01-10', source: 'receipt', cents: 535 }),
    ]);
    expect(hints).toContainEqual(expect.objectContaining({ ...tea, source: 'receipt', day: weekOne.day }));
    expect((await history({ barcode: coffee.barcode })).prices).toContainEqual(
      expect.objectContaining({ day: '2024-01-10', source: 'receipt', cents: 535 }));
    const allCoffee = (await history({ store: 'ALDI', search: coffee.name })).prices;
    expect(allCoffee.filter((row: { source: string }) => row.source === 'receipt')
      .map((row: { cents: number }) => row.cents)).toEqual([535, 505, 480]);

    // Two prices from one receipt can refer to different weights, even under
    // different names and equivalent short and padded forms of a single code.
    const weighted = { ...coffee, name: 'KOFFIE KG', cents: 351 };
    const mixed = await write({ ...receipt, day, lines: [weighted,
      { ...weighted, name: 'KOFFIE LOS', barcode: coffee.barcode.padStart(14, '0'), cents: 297 }] });
    expect(mixed.priceHints.some((p: { barcode?: string }) => p.barcode?.endsWith(coffee.barcode))).toBe(false);
    expect((await history({ barcode: coffee.barcode })).prices).toEqual(expect.arrayContaining([
      expect.objectContaining({ cents: 351 }), expect.objectContaining({ cents: 297 }),
    ]));
    const next = await write({ ...receipt, day, totalCents: 702, lines: [weighted, weighted] });
    expect(next.priceHints).toContainEqual(expect.objectContaining({ name: weighted.name, cents: 351 }));
    // Only spellings from consistent batches return after the newer receipt.
    expect(next.priceHints).toContainEqual(expect.objectContaining({ name: coffee.name, cents: 535 }));
    expect(next.priceHints).not.toContainEqual(expect.objectContaining({ name: 'KOFFIE LOS' }));
    expect(next.receipts).toContainEqual(expect.objectContaining({ day, store: 'ALDI', totalCents: 702 }));
    expect((await history({ store: 'ALDI', search: weighted.name })).prices).toHaveLength(1);

    // Reusing a learned label for different products must invalidate the alias.
    const milkA = await member('POST', 'grocery-items', { familyId, name: 'Melk' }, 201);
    const milkB = await member('POST', 'grocery-items', { familyId, name: 'Geitenmelk' }, 201);
    const ambiguous = await write({ ...paid, totalCents: 335, lines: [
      { ...paid.lines[0], matchId: milkA.id, quantity: 1 },
      { ...paid.lines[0], matchId: milkB.id, quantity: 1, cents: 176 },
    ] });
    expect(ambiguous.aliases).not.toContainEqual(expect.objectContaining({ label: 'melk vol 1l' }));
    expect(ambiguous.receipts).toContainEqual(expect.objectContaining({ day, store: 'ALDI', totalCents: 335 }));

    // A correction must keep the original receipt order and the list links.
    const id = after.receipts[0].id;
    await owner('POST', 'shopping/' + other.id + '/receipt-detail', { id }, 404);
    await member('POST', 'shopping/' + other.id + '/receipt-detail', { id }, 404);
    const detail = await member('POST', shopping + '/receipt-detail', { id });
    const lines = detail.lines.map((l: { name: string }) => l.name === 'Brood'
      ? { cents: 211, quantity: 2, discounted: false } : { cents: 140, quantity: 1, discounted: false });
    const correction = { action: 'correctReceipt', id, revision: 0, totalCents: 562, lines };
    await owner('POST', 'shopping/' + other.id, correction, 404);
    await member('POST', 'shopping/' + other.id, correction, 403);
    await owner('POST', shopping, { ...correction, lines: [] }, 400);
    const saved = await member('POST', shopping, correction);
    expect(saved.receipts).toHaveLength(ambiguous.receipts.length);
    expect(saved.receipts).toContainEqual({ id, day, store: 'ALDI', totalCents: 562, revision: 1 });
    await owner('POST', shopping, correction, 409);
    expect((await owner('GET', 'grocery-items/' + familyId))).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: bread.id, completed: true, priceCents: 422 }),
      expect.objectContaining({ id: main.id, completed: true, priceCents: null }),
    ]));
    expect((await history({ store: 'ALDI', search: 'Brood' })).prices).toEqual(expect.arrayContaining([
      expect.objectContaining({ cents: 211, discounted: false }), expect.objectContaining({ cents: 205, discounted: true }),
    ]));
    expect((await write(paid)).duplicateReceipt).toBe(true);
    expect((await write({ ...receipt, day, totalCents: 562, lines: detail.lines.map((l: {name: string}, i: number) =>
      ({ ...lines[i], name: l.name, barcode: null })) })).duplicateReceipt).toBe(true);
    expect((await read()).receipts).toEqual(saved.receipts);

    // Simulate a 1.25 ticket. Only its total is recoverable. Two competing
    // updates must never create two expenses or invent missing products.
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl || !['127.0.0.1', 'localhost'].includes(new URL(dbUrl).hostname)) throw Error('Local database required');
    const db = new pg.Client({ connectionString: dbUrl });
    await db.connect();
    const legacy = randomUUID();
    try {
      await db.query("INSERT INTO shopping_private.receipts (family_id, id, day, store, total_cents, fingerprint) VALUES ($1, $2, $3, 'ALDI', 400, $4)",
        [familyId, legacy, day, randomUUID()]);
    } finally { await db.end(); }
    const oldDetail = await owner('POST', shopping + '/receipt-detail', { id: legacy });
    expect(oldDetail.lines).toEqual([]);
    await owner('POST', shopping, { ...correction, id: legacy }, 400);
    await write({ ...correction, id: legacy, totalCents: 405, lines: [] });
    await member('POST', shopping, { ...correction, id: legacy, totalCents: 406, lines: [] }, 409);
    const revised = await read();
    expect(revised.receipts).toHaveLength(saved.receipts.length + 1);
    expect(revised.receipts).toContainEqual({ id: legacy, day, store: 'ALDI', totalCents: 405, revision: 1 });
    expect(revised.storePrices).toEqual(saved.storePrices);

    // A paid ticket repeats a full day of imported prices. Paging past it
    // must skip the older copies and still see the day beyond the next page.
    const storePage = { store: 'SPAR', search: '' };
    const imported = { ...receipt, store: storePage.store, day: '2025-01-03',
      lines: Array.from({ length: 30 }, (_, i) => ({ name: 'Pasta ' + i, barcode: null, cents: 100, discounted: false })),
    };
    await write({ ...price, store: storePage.store, day: '2025-01-01', name: 'Oude kaas' });
    await write({ ...imported, day: '2025-01-02' });
    await write(imported);
    await write({ ...imported, totalCents: 3000 });
    const firstPage = await history(storePage);
    expect(firstPage.next?.day).toBe(imported.day);
    const secondPage = await history({ ...storePage, before: firstPage.next });
    expect(secondPage.prices.map((row: { day: string }) => row.day)).toEqual(Array(30).fill('2025-01-02'));
    expect(secondPage.next?.day).toBe('2025-01-02');
    const lastPage = await history({ ...storePage, before: secondPage.next });
    expect(lastPage).toMatchObject({ prices: [{ name: 'Oude kaas' }], next: null });

    // A portion belongs to the receipt but must never become a fixed package price.
    const portion = { name: 'Biefstuk', barcode: '12345678', discounted: false, cents: 460, variableWeight: true };
    const cuts = { ...receipt, day, lines: [portion, { ...portion, cents: 530 }] };
    await owner('POST', shopping, cuts, 400);
    await owner('POST', shopping, { ...cuts, totalCents: 920, lines: [{ ...portion, quantity: 2 }] }, 400);
    const portions = await write({ ...cuts, totalCents: 990 });
    const portionId = portions.receipts.find((r: { totalCents: number }) => r.totalCents === 990).id;
    const portionsDetail = () => member('POST', shopping + '/receipt-detail', { id: portionId });
    expect((await portionsDetail()).lines).toMatchObject([
      { variableWeight: true, cents: 460 }, { variableWeight: true, cents: 530 },
    ]);
    expect(portions.storePrices).not.toContainEqual(expect.objectContaining({ name: portion.name }));
    const adjust = { action: 'correctReceipt', id: portionId, revision: 0, totalCents: 1060,
      lines: [1, 2].map(() => ({ quantity: 1, cents: 530, discounted: false })) };
    await owner('POST', shopping, { ...adjust, lines: [{ ...adjust.lines[0], quantity: 2 }, adjust.lines[1]] }, 400);
    const equal = await write(adjust);
    expect((await portionsDetail()).lines).toMatchObject([
      { variableWeight: true, cents: 530 }, { variableWeight: true, cents: 530 },
    ]);
    expect(equal.priceHints).not.toContainEqual(expect.objectContaining({ name: portion.name }));
    expect((await history({ barcode: portion.barcode })).prices).not.toContainEqual(expect.objectContaining({ name: portion.name }));
    expect((await history({ store: 'ALDI', search: portion.name })).prices).toHaveLength(0);

    // Both revisions have the same barcode. Only the current fixed-price line belongs in history.
    const pack = { name: 'Noten', barcode: '87654321', cents: 199, discounted: false };
    const nuts = await write({ ...receipt, day, totalCents: 609, lines: [
      pack, { ...pack, variableWeight: true, cents: 410 },
    ] });
    const nutsId = nuts.receipts.find((r: { totalCents: number }) => r.totalCents === 609).id;
    await write({ action: 'correctReceipt', id: nutsId, revision: 0, totalCents: 629, lines: [
      { quantity: 1, cents: 219, discounted: false }, { quantity: 1, cents: 410, discounted: false },
    ] });
    expect((await history({ barcode: pack.barcode.padStart(14, '0') })).prices)
      .toMatchObject([{ ...pack, cents: 219, source: 'receipt' }]);
  } finally {
    if (users[0]) await admin.from('families').delete().eq('created_by', users[0]);
    await Promise.all(users.map(id => admin.auth.admin.deleteUser(id)));
  }
});
