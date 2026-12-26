import { groceryCreateRef } from "../shared/grocery-create-ref";
import { snapshotETag } from "../shared/snapshot-etag";
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getClaims: vi.fn(async () => ({
        data: {
          claims: {
            sub: 'user-1',
            email: 'user1@test.dev',
            user_metadata: { name: 'User One' },
          },
          header: { alg: 'RS256' },
        },
        error: null,
      })),
    },
  }),
}));

vi.mock('pg', () => ({
  Pool: vi.fn(function Pool() {
    return {
      on: vi.fn(),
      query: vi.fn(),
    };
  }),
}));

let fakeDb: ReturnType<typeof createFakeDb>;
let fakeDbConfig: {
  memberFamilyIds: string[];
  groceryItems: Record<string, Array<Record<string, unknown>>>;
  deleteReturning?: Array<Record<string, unknown>>;
  existingItemCompleted?: boolean;
  role?: 'admin' | 'member';
};

vi.mock('drizzle-orm/node-postgres', () => ({
  drizzle: () => fakeDb,
}));

function conditionParams(condition: any): unknown[] {
  if (!condition || typeof condition !== 'object') {
    return [];
  }

  const params: unknown[] = [];
  const seen = new Set<object>();
  const visit = (value: any) => {
    if (!value || typeof value !== 'object') {
      return;
    }
    if (seen.has(value)) {
      return;
    }
    seen.add(value);

    if (value.constructor?.name === 'Param') {
      params.push(value.value);
      return;
    }

    for (const entry of Object.values(value)) {
      if (Array.isArray(entry)) {
        entry.forEach(visit);
      } else {
        visit(entry);
      }
    }
  };

  visit(condition);
  return params;
}

function selectRowsFor(condition: any, selectedFields?: Record<string, unknown>) {
  const params = conditionParams(condition);
  const familyId = params.includes('family-2') ? 'family-2' : 'family-1';

  if (selectedFields && 'count' in selectedFields) {
    return [{ count: fakeDbConfig.memberFamilyIds.length }];
  }

  if (selectedFields && 'addedByUserId' in selectedFields) {
    return (fakeDbConfig.groceryItems[familyId] ?? []).map((item) => ({
      ...item,
      addedByUserId: item.addedByUserId ?? 'user-1',
      sortOrder: item.sortOrder ?? 0,
    }));
  }

  if (selectedFields && 'id' in selectedFields && !('addedByUserId' in selectedFields) && !('completed' in selectedFields)) {
    const items = fakeDbConfig.groceryItems[familyId] ?? [];
    const pendingOnly = params.includes(false);
    return items
      .filter((item) => !pendingOnly || item.completed === false)
      .map((item) => ({ id: item.id }));
  }

  if (selectedFields && 'id' in selectedFields && 'completed' in selectedFields && !('addedByUserId' in selectedFields)) {
    const itemId = params.find((param) => typeof param === 'number');
    const scopedFamilyId = params.includes('family-2') ? 'family-2' : 'family-1';
    const items = fakeDbConfig.groceryItems[scopedFamilyId] ?? [];
    const item = items.find((entry) => entry.id === itemId);
    if (item) {
      return [{ id: item.id, completed: item.completed ?? false }];
    }
    if (itemId === 10) {
      return [{ id: 10, completed: fakeDbConfig.existingItemCompleted ?? false }];
    }
    return [];
  }

  if (selectedFields && 'completed' in selectedFields && !('addedByUserId' in selectedFields)) {
    return [{ completed: fakeDbConfig.existingItemCompleted ?? true }];
  }

  if (selectedFields && 'userName' in selectedFields && 'userId' in selectedFields) {
    return [{ userId: 'user-1', userName: 'User One' }];
  }

  if (params.includes(10)) {
    return [{
      id: 10,
      name: 'Milk',
      completed: true,
      addedBy: 'User One',
      familyId,
      addedAt: new Date('2026-01-01T00:00:00.000Z'),
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
    }];
  }

  const rowId = params.find(value => typeof value === 'number');
  if (!selectedFields && rowId !== undefined) {
    const item = fakeDbConfig.groceryItems[familyId]?.find(row => row.id === rowId);
    return item ? [{ archivedAt: null, addedBy: 'user-1', ...item }] : [];
  }

  if (!fakeDbConfig.memberFamilyIds.includes(familyId)) {
    return [];
  }

  return [{
    familyId,
    userId: 'user-1',
    userEmail: 'user1@test.dev',
    userName: 'User One',
    role: fakeDbConfig.role ?? 'member',
  }];
}

function createSelectBuilder(selectedFields?: Record<string, unknown>) {
  return {
    rows: [] as any[],
    from() {
      return this;
    },
    leftJoin() {
      return this;
    },
    innerJoin() {
      return this;
    },
    where(condition: any) {
      this.rows = selectRowsFor(condition, selectedFields);
      return this;
    },
    orderBy() {
      if (this.rows.some((row) => "sortOrder" in row)) {
        this.rows = [...this.rows].sort(
          (left, right) => (left.sortOrder ?? 0) - (right.sortOrder ?? 0),
        );
      }
      return this;
    },
    limit() {
      return this;
    },
    for(mode: string) {
      fakeDb.locks.push(mode);
      return this;
    },
    then(resolve: any, reject: any) {
      return Promise.resolve(this.rows).then(resolve, reject);
    },
  };
}

function createFakeDb() {
  return {
    transaction: vi.fn(async (callback) => callback(fakeDb)),
    locks: [] as string[],
    execute: vi.fn(),
    insertedValues: null as any,
    lastUpdates: null as any,
    updateWhereParams: [] as unknown[],
    deleteWhereParams: [] as unknown[],
    select: vi.fn((fields?: Record<string, unknown>) => createSelectBuilder(fields)),
    insert: vi.fn(() => ({
      values: (values: any) => {
        fakeDb.insertedValues = values;
        return {
          returning: vi.fn(async () => [{
            id: 10,
            completed: false,
            addedAt: new Date('2026-01-01T00:00:00.000Z'),
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            ...values,
          }]),
        };
      },
    })),
    update: vi.fn(() => ({
      set: (updates: any) => {
        fakeDb.lastUpdates = updates;
        return {
        where: (condition: any) => {
          fakeDb.updateWhereParams = conditionParams(condition);
          const itemId = fakeDb.updateWhereParams.find((param) => typeof param === 'number');
          const familyId = fakeDb.updateWhereParams.includes('family-2') ? 'family-2' : 'family-1';
          if (itemId !== undefined && updates.sortOrder !== undefined) {
            const items = fakeDbConfig.groceryItems[familyId] ?? [];
            const target = items.find((item) => item.id === itemId);
            if (target) {
              target.sortOrder = updates.sortOrder;
            }
          }
          return {
            returning: vi.fn(async () => [{
              id: 10,
              name: updates.name ?? 'Milk',
              quantity: updates.quantity ?? null,
              unit: updates.unit ?? null,
              notes: updates.notes ?? null,
              completed: updates.completed ?? false,
              addedBy: updates.addedBy ?? 'user-1',
              familyId: fakeDb.updateWhereParams.includes('family-2') ? 'family-2' : 'family-1',
              addedAt: updates.addedAt ?? new Date('2026-01-01T00:00:00.000Z'),
              createdAt: new Date('2026-01-01T00:00:00.000Z'),
            }]),
          };
        },
      };
      },
    })),
    delete: vi.fn(() => ({
      where: (condition: any) => {
        fakeDb.deleteWhereParams = conditionParams(condition);
        return {
          returning: vi.fn(async () => fakeDbConfig.deleteReturning ?? [{ id: 10 }]),
        };
      },
    })),
  };
}

async function request(method: string, url: string, body?: unknown, ifNoneMatch?: string) {
  const { default: handler } = await import('../api/index.js');
  const req = {
    method,
    url,
    headers: {
      authorization: 'Bearer test-token',
      host: 'localhost',
      'if-none-match': ifNoneMatch,
    },
    body,
  };
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) {
      this.headers[name] = value;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: unknown) {
      this.body = data;
      return this;
    },
    end() {
      return this;
    },
  };

  await handler(req, res);
  return res;
}

// The first load of the API takes seconds; keep it out of the first test's time limit.
beforeAll(() => import('../api/index.js'), 60_000);

describe('grocery item family scoping', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.DATABASE_URL = 'postgres://test';
    process.env.SUPABASE_URL = 'http://supabase.test';
    process.env.SUPABASE_ANON_KEY = 'anon-test-key';
    fakeDbConfig = {
      memberFamilyIds: ['family-1', 'family-2'],
      deleteReturning: undefined,
      groceryItems: {
        'family-1': [{
          id: 1,
          name: 'Brood',
          quantity: null,
          unit: null,
          notes: null,
          completed: false,
          addedByUserId: 'user-1',
          familyId: 'family-1',
          addedAt: new Date('2026-01-01T00:00:00.000Z'),
          sortOrder: 0,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        }, {
          id: 3,
          name: 'Kaas',
          quantity: null,
          unit: null,
          notes: null,
          completed: false,
          addedByUserId: 'user-1',
          familyId: 'family-1',
          addedAt: new Date('2026-01-03T00:00:00.000Z'),
          sortOrder: 1,
          createdAt: new Date('2026-01-03T00:00:00.000Z'),
        }],
        'family-2': [{
          id: 2,
          name: 'Melk',
          quantity: '2',
          unit: 'L',
          notes: null,
          completed: false,
          addedByUserId: 'user-1',
          familyId: 'family-2',
          addedAt: new Date('2026-01-02T00:00:00.000Z'),
          sortOrder: 0,
          createdAt: new Date('2026-01-02T00:00:00.000Z'),
        }],
      },
      existingItemCompleted: true,
    };
    fakeDb = createFakeDb();
    fakeDb.execute.mockImplementation(async (statement) => {
      const { sql, params } = new PgDialect().sqlToQuery(statement);
      if (sql.includes('unnest') && sql.includes('sort_order')) {
        const [orderedIds, familyId] = params as [number[], string];
        const items = fakeDbConfig.groceryItems[familyId] ?? [];
        orderedIds.forEach((id, index) => {
          const target = items.find((item) => item.id === id);
          if (target) {
            target.sortOrder = index;
          }
        });
      }
      return undefined;
    });
  });

  it('accepts a changed field when only unrelated fields were edited remotely', async () => {
    const response = await request('PATCH', '/api/grocery-items/2', {
      familyId: 'family-2', quantity: '3', expected: { archivedAt: null, quantity: '2' },
    });
    expect(response.statusCode).toBe(200);
    expect(fakeDb.lastUpdates).toEqual({ quantity: '3' });
    expect(fakeDb.locks).toEqual(['update', 'share', 'update']);
  });

  it.each(['PATCH', 'DELETE'])('rejects stale %s requests before writing', async (method) => {
    const response = await request(method, '/api/grocery-items/2?familyId=family-2', {
      familyId: 'family-2', quantity: '3', expected: { archivedAt: null, quantity: '1' },
    });
    expect(response.statusCode).toBe(409);
    expect(fakeDb.update).not.toHaveBeenCalled();
    expect(fakeDb.delete).not.toHaveBeenCalled();
  });

  it('treats a repeated delete of an archived item as already done', async () => {
    Object.assign(fakeDbConfig.groceryItems['family-2'][0], { archivedAt: new Date(), completed: true });
    const response = await request('DELETE', '/api/grocery-items/2?familyId=family-2', {
      expected: { archivedAt: null, completed: true },
    });
    expect(response.statusCode).toBe(404);
    expect(fakeDb.update).not.toHaveBeenCalled();
  });

  it('refuses to reopen an item archived by another shopper', async () => {
    Object.assign(fakeDbConfig.groceryItems['family-2'][0], { archivedAt: new Date(), completed: true });
    const response = await request('PATCH', '/api/grocery-items/2', {
      familyId: 'family-2', completed: false, expected: { archivedAt: null, completed: true },
    });
    expect(response.statusCode).toBe(409);
    expect(fakeDb.update).not.toHaveBeenCalled();
  });

  it('returns an already applied toggle without changing the purchase time', async () => {
    fakeDbConfig.groceryItems['family-2'][0].completed = true;
    const response = await request('PATCH', '/api/grocery-items/2', {
      familyId: 'family-2', completed: true, expected: { archivedAt: null, completed: false },
    });
    expect(response.statusCode).toBe(200);
    expect(fakeDb.update).not.toHaveBeenCalled();
  });

  it('distinguishes an absent item from revoked membership', async () => {
    const patch = { familyId: 'family-2', completed: true, expected: { archivedAt: null, completed: false } };
    expect((await request('PATCH', '/api/grocery-items/42', patch)).statusCode).toBe(404);
    fakeDbConfig.memberFamilyIds = ['family-1'];
    expect((await request('PATCH', '/api/grocery-items/42', patch)).statusCode).toBe(403);
  });

  it('validates, accepts and limits authenticated client error reports', async () => {
    const path = '/api/client-errors';
    const report = { kind: 'render', name: 'Error', version: '1.13.0', screen: 'settings' };
    expect((await request('POST', path, {})).statusCode).toBe(400);
    const response = await request('POST', path, report);
    expect(response.statusCode).toBe(204);
    expect(response.body).toBeUndefined();
    expect((await request('POST', path, report)).statusCode).toBe(429);
  });

  it('returns grocery items for a family the user belongs to', async () => {
    const res = await request('GET', '/api/grocery-items/family-2');

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([{
      id: 2,
      name: 'Melk',
      quantity: '2',
      unit: 'L',
      notes: null,
      completed: false,
      addedBy: 'User One',
      addedByName: 'User One',
      familyId: 'family-2',
      addedAt: new Date('2026-01-02T00:00:00.000Z'),
      sortOrder: 0,
      createdAt: new Date('2026-01-02T00:00:00.000Z'),
    }]);
  });

  it('rechecks membership and the complete list before returning a private 304', async () => {
    const url = '/api/grocery-items/family-2';
    const first = await request('GET', url);
    const tag = first.headers.ETag;
    const read = () => request('GET', url, undefined, tag);
    const otherUser = await snapshotETag('user-2', url, JSON.stringify(first.body));
    expect((await request('GET', url, undefined, otherUser)).statusCode).toBe(200);
    expect(await read()).toMatchObject({
      statusCode: 304, body: undefined, headers: { ETag: tag, 'Cache-Control': 'private, no-store' },
    });
    fakeDbConfig.groceryItems['family-2'][0].notes = 'Nieuw';
    expect(await read()).toMatchObject({ statusCode: 200, body: [{ notes: 'Nieuw' }] });
    fakeDbConfig.memberFamilyIds = [];
    expect((await read()).statusCode).toBe(403);
  });

  it('only revalidates shopping data for the requested family while membership still holds', async () => {
    const url = '/api/shopping/11111111-1111-4111-8111-111111111111';
    const row = { lists: [], purchases: [], recurring: [], budgetCents: 500 };
    fakeDb.execute.mockResolvedValue({ rows: [row] });
    const tag = (await request('GET', url)).headers.ETag;
    const read = (path = url) => request('GET', path, undefined, tag);
    expect((await read()).statusCode).toBe(304);
    expect((await read('/api/shopping/22222222-2222-4222-8222-222222222222')).statusCode).toBe(200);
    fakeDb.execute.mockResolvedValueOnce({ rowCount: 1 });
    expect(await request('POST', url, { action: 'createList', name: 'Markt' }, tag))
      .toMatchObject({ statusCode: 200, body: row });
    row.budgetCents++;
    expect(await read()).toMatchObject({ statusCode: 200, body: { budgetCents: 501 } });
    fakeDb.execute.mockResolvedValue({ rows: [] });
    expect((await read()).statusCode).toBe(403);
  });

  it('updates addedAt and addedBy when a completed item is put back on the list', async () => {
    fakeDbConfig.existingItemCompleted = true;

    const res = await request('PATCH', '/api/grocery-items/10', {
      completed: false,
      familyId: 'family-2',
    });

    expect(res.statusCode).toBe(200);
    expect(fakeDb.lastUpdates).toMatchObject({
      completed: false,
      addedBy: 'user-1',
    });
    expect(fakeDb.lastUpdates.addedAt).toBeInstanceOf(Date);
    expect(res.body.addedBy).toBe('User One');
    expect(res.body.addedAt).toBeInstanceOf(Date);
  });

  it('does not refresh addedAt when updating notes on an already pending item', async () => {
    fakeDbConfig.existingItemCompleted = false;

    const res = await request('PATCH', '/api/grocery-items/10', {
      notes: 'Vers',
      familyId: 'family-2',
    });

    expect(res.statusCode).toBe(200);
    expect(fakeDb.lastUpdates).toEqual({ notes: 'Vers' });
  });

  it('rejects grocery list requests for families the user does not belong to', async () => {
    fakeDbConfig.memberFamilyIds = ['family-1'];

    const res = await request('GET', '/api/grocery-items/family-2');

    expect(res.statusCode).toBe(403);
    expect(res.body).toMatchObject({ message: 'Access denied: Not a member of this family' });
  });

  it('rejects grocery queries scoped to a non-member familyId', async () => {
    fakeDbConfig.memberFamilyIds = ['family-1'];

    const res = await request('GET', '/api/grocery-items?familyId=family-2');

    expect(res.statusCode).toBe(403);
    expect(res.body).toMatchObject({ message: 'Access denied: Not a member of this family' });
  });

  it.each([undefined, null, 'c0d47a4d-b029-40c5-aeea-92788be1fe03'])(
    'computes the next active position in the insert for the requested family and list %s',
    async (listId) => {
      if (listId) fakeDb.execute.mockResolvedValueOnce({ rowCount: 1 });
      const res = await request('POST', '/api/grocery-items', {
        name: 'Milk', familyId: 'family-2', listId,
      });

      expect(res.statusCode).toBe(201);
      expect(fakeDb.insertedValues.familyId).toBe('family-2');
      expect(fakeDb.insertedValues.addedByName).toBe('User One');
      expect(fakeDb.select).toHaveBeenCalledTimes(2); // Family and membership locks only.
      expect(fakeDb.execute).toHaveBeenCalledTimes(listId ? 1 : 0);
      const { sql, params } = new PgDialect().sqlToQuery(fakeDb.insertedValues.sortOrder);
      expect(sql).toContain('COALESCE(MAX("grocery_items"."sort_order"), -1) + 1');
      expect(sql).toContain('"family_id" = $1');
      expect(sql).toContain(listId ? '"list_id" = $2' : '"list_id" is null');
      expect(sql).toContain('"archived_at" is null');
      expect(params).toEqual(listId ? ['family-2', listId] : ['family-2']);
    },
  );

  it('stores optional notes when creating an item', async () => {
    const res = await request('POST', '/api/grocery-items', {
      name: 'Melk',
      notes: '  Halfvolle melk  ',
      familyId: 'family-2',
    });

    expect(res.statusCode).toBe(201);
    expect(fakeDb.insertedValues.notes).toBe('Halfvolle melk');
  });

  it('acknowledges a retried offline create without duplicating an already completed item', async () => {
    const input = {
      name: 'Milk', familyId: 'family-2', completed: true, clientMutationId: 'queue-id',
    };
    fakeDb.execute.mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 1 })
      .mockResolvedValueOnce({ rowCount: 0 }).mockResolvedValueOnce({ rows: [{ item_id: 10 }] });
    const first = await request('POST', '/api/grocery-items', input);
    const retry = await request('POST', '/api/grocery-items', input);
    expect(fakeDb.insertedValues.createRef).toBe(groceryCreateRef('user-1', 'family-2', input.clientMutationId));
    expect(first.body).toMatchObject({ id: 10, completed: true, completedAt: expect.any(Date) });
    expect(retry.body).toMatchObject({ id: 10, completed: true, familyId: 'family-2' });
    expect(fakeDb.insert).toHaveBeenCalledOnce();
    expect(fakeDb.transaction).toHaveBeenCalledTimes(2);
    fakeDbConfig.memberFamilyIds = ['family-1'];
    const denied = await request('POST', '/api/grocery-items', input);
    expect(denied.statusCode).toBe(403);
    expect(fakeDb.execute).toHaveBeenCalledTimes(4);
  });

  it('clears explicit nulls without overwriting omitted fields', async () => {
    const response = await request('PATCH', '/api/grocery-items/10', {
      notes: null, unit: null, quantity: null, familyId: 'family-2',
    });
    expect(response.statusCode).toBe(200);
    expect(fakeDb.lastUpdates).toEqual({ notes: null, unit: null, quantity: null });
  });

  it('skips member lookup when the active list contains display-name snapshots', async () => {
    fakeDbConfig.groceryItems['family-2'][0].addedByName = 'Snapshot';
    const response = await request('GET', '/api/grocery-items/family-2');
    expect(response.body[0].addedBy).toBe('Snapshot');
    expect(fakeDb.select).toHaveBeenCalledTimes(2);
  });

  it('stores optional quantity and unit when creating an item', async () => {
    const res = await request('POST', '/api/grocery-items', {
      name: 'Melk',
      quantity: ' 2 ',
      unit: ' L ',
      familyId: 'family-2',
    });

    expect(res.statusCode).toBe(201);
    expect(fakeDb.insertedValues.quantity).toBe('2');
    expect(fakeDb.insertedValues.unit).toBe('L');
  });

  it('updates item names without changing completion state', async () => {
    const res = await request('PATCH', '/api/grocery-items/10', {
      name: '  Havermelk  ',
      familyId: 'family-2',
    });

    expect(res.statusCode).toBe(200);
    expect(fakeDb.lastUpdates).toEqual({ name: 'Havermelk' });
    expect(res.body.name).toBe('Havermelk');
  });

  it('updates items using the requested family scope', async () => {
    const res = await request('PATCH', '/api/grocery-items/10', {
      completed: true,
      familyId: 'family-2',
    });

    expect(res.statusCode).toBe(200);
    expect(fakeDb.updateWhereParams).toContain('family-2');
  });

  it('deletes items using the requested family scope', async () => {
    fakeDbConfig.existingItemCompleted = false;

    const res = await request('DELETE', '/api/grocery-items/10?familyId=family-2');

    expect(res.statusCode).toBe(200);
    expect(fakeDb.deleteWhereParams).toContain('family-2');
  });

  it('archives completed items instead of deleting them', async () => {
    fakeDbConfig.existingItemCompleted = true;

    const res = await request('DELETE', '/api/grocery-items/10?familyId=family-2');

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ archived: true });
    expect(fakeDb.lastUpdates).toMatchObject({ archivedAt: expect.any(Date) });
  });

  it('returns 404 when deleting a missing grocery item', async () => {
    fakeDbConfig.deleteReturning = [];
    fakeDbConfig.existingItemCompleted = false;

    const res = await request('DELETE', '/api/grocery-items/999?familyId=family-1');

    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({ message: 'Item not found' });
  });

  it('reorders pending grocery items for a family', async () => {
    const res = await request('PATCH', '/api/grocery-items/reorder', {
      familyId: 'family-1',
      orderedIds: [3, 1],
    });

    expect(res.statusCode).toBe(200);
    expect(res.body.items).toEqual([
      {
        id: 3,
        name: 'Kaas',
        quantity: null,
        unit: null,
        notes: null,
        completed: false,
        addedBy: 'User One',
        addedByName: 'User One',
        familyId: 'family-1',
        addedAt: new Date('2026-01-03T00:00:00.000Z'),
        sortOrder: 0,
        createdAt: new Date('2026-01-03T00:00:00.000Z'),
      },
      {
        id: 1,
        name: 'Brood',
        quantity: null,
        unit: null,
        notes: null,
        completed: false,
        addedBy: 'User One',
        addedByName: 'User One',
        familyId: 'family-1',
        addedAt: new Date('2026-01-01T00:00:00.000Z'),
        sortOrder: 1,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
    ]);
  });

  it('persists reorder with a single batch SQL update', async () => {
    await request('PATCH', '/api/grocery-items/reorder', {
      familyId: 'family-1',
      orderedIds: [3, 1],
    });

    expect(fakeDb.transaction).toHaveBeenCalledOnce();
    expect(fakeDb.execute).toHaveBeenCalledOnce();
    const statement = new PgDialect().sqlToQuery(fakeDb.execute.mock.calls[0][0]);
    expect(statement.sql).toContain('unnest');
    expect(statement.sql).toContain('gi.list_id IS NULL');
    expect(statement.sql).toContain('IS DISTINCT FROM');
    expect(statement.params).toEqual([[3, 1], 'family-1']);
    expect(fakeDb.update).not.toHaveBeenCalled();
  });

  it('scopes both parts of clear and reorder to the same named list', async () => {
    const listId = 'c0d47a4d-b029-40c5-aeea-92788be1fe03';
    const reorder = await request('PATCH', '/api/grocery-items/reorder', {
      familyId: 'family-1', orderedIds: [3, 1], listId,
    });
    expect(reorder.statusCode).toBe(200);
    const statement = new PgDialect().sqlToQuery(fakeDb.execute.mock.calls[0][0]);
    expect(statement.sql).toContain('gi.list_id =');
    expect(statement.params).toEqual([[3, 1], 'family-1', listId]);
    const cleared = await request('DELETE', '/api/grocery-items/delete-all/family-1?listId=' + listId);
    expect(cleared.statusCode).toBe(200);
    expect(fakeDb.updateWhereParams).toContain(listId);
    expect(fakeDb.deleteWhereParams).toContain(listId);
  });

  it('rejects invalid and conflicting list selections before changing any rows', async () => {
    const path = '/api/grocery-items/mark-all-completed/family-1?listId=';
    expect((await request('PATCH', path + 'bad')).statusCode).toBe(400);
    expect((await request('PATCH', path + 'c0d47a4d-b029-40c5-aeea-92788be1fe03', { listId: null })).statusCode).toBe(400);
    expect(fakeDb.update).not.toHaveBeenCalled();
  });

  it('disallows creating grocery rows for a list outside the family', async () => {
    fakeDb.execute.mockResolvedValueOnce({ rowCount: 0 });
    const response = await request('POST', '/api/grocery-items', {
      familyId: 'family-1', listId: 'c0d47a4d-b029-40c5-aeea-92788be1fe03', name: 'Kaas',
    });
    expect(response.statusCode).toBe(404);
    expect(fakeDb.insert).not.toHaveBeenCalled();
  });

  it.each([
    ['POST', '/api/grocery-items', { name: 'Melk', familyId: 'family-2' }],
    ['PATCH', '/api/grocery-items/10', { completed: true, familyId: 'family-2' }],
    ['DELETE', '/api/grocery-items/10?familyId=family-2', undefined],
    ['PATCH', '/api/grocery-items/reorder', { orderedIds: [2], familyId: 'family-2' }],
    ['DELETE', '/api/grocery-items/delete-all/family-2', undefined],
    ['PATCH', '/api/grocery-items/mark-all-pending/family-2', undefined],
    ['PATCH', '/api/grocery-items/mark-all-completed/family-2', undefined],
  ] as const)('locks the family and rechecks access before %s %s', async (method, url, body) => {
    fakeDbConfig.memberFamilyIds = ['family-1'];
    const res = await request(method, url, body);
    expect(res.statusCode).toBe(403);
    expect(fakeDb.transaction).toHaveBeenCalledOnce();
    expect(fakeDb.locks).toEqual(['update', 'share']);
    expect(fakeDb.insert).not.toHaveBeenCalled();
    expect(fakeDb.update).not.toHaveBeenCalled();
    expect(fakeDb.delete).not.toHaveBeenCalled();
    expect(fakeDb.execute).not.toHaveBeenCalled();
  });

  it('uses the same transaction for both halves of a clear and reports commit failure safely', async () => {
    const tx = createFakeDb();
    fakeDb.transaction.mockImplementationOnce(async (callback) => {
      await callback(tx);
      throw Object.assign(new Error('SQL params: private shopping notes'), { status: 413 });
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await request('DELETE', '/api/grocery-items/delete-all/family-2');
      expect(tx.delete).toHaveBeenCalledOnce();
      expect(tx.update).toHaveBeenCalledOnce();
      expect(fakeDb.delete).not.toHaveBeenCalled();
      expect(fakeDb.update).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(500);
      expect(res.body).toEqual({ message: 'Internal server error' });
      expect(error).toHaveBeenCalledOnce();
      expect(JSON.stringify(error.mock.calls)).not.toContain('private shopping notes');
    } finally {
      error.mockRestore();
    }
  });

  it('rejects reorder requests that omit pending items', async () => {
    const res = await request('PATCH', '/api/grocery-items/reorder', {
      familyId: 'family-1',
      orderedIds: [1],
    });

    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ message: 'Alle openstaande items moeten worden meegestuurd' });
  });
});
