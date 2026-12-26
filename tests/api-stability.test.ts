import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableName } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { request } from './helpers/api-request';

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
      query: vi.fn(async () => undefined),
    };
  }),
}));

type FakeDbConfig = {
  membershipCount?: number;
  membershipFamilyId?: string | null;
  role?: string;
  groceryItems?: Array<Record<string, unknown>>;
};

let fakeDbConfig: FakeDbConfig;
let fakeDb: ReturnType<typeof createFakeDb>;

const conditionParams = (condition: any): unknown[] => new PgDialect().sqlToQuery(condition).params;

function createSelectBuilder(selectedFields?: Record<string, unknown>) {
  return {
    rows: [] as unknown[],
    table: '',
    from(table: Parameters<typeof getTableName>[0]) {
      this.table = getTableName(table);
      return this;
    },
    where(condition: unknown) {
      const params = conditionParams(condition);

      if (this.table === 'grocery_items') {
        const familyItems = (fakeDbConfig.groceryItems ?? []).filter((item) => params.includes(item.familyId));
        if (selectedFields && 'count' in selectedFields) {
          this.rows = [{ count: familyItems.length - fakeDb.deletedItemIds.length }];
        } else {
          const query = new PgDialect().sqlToQuery(condition as any);
          expect(query.sql).toContain('"archived_at" is null');
          expect(query.params).toContain(false);
          this.rows = familyItems.filter((item) => !item.archivedAt && !item.completed);
        }
        return this;
      }

      if (selectedFields && 'count' in selectedFields) {
        this.rows = [{ count: fakeDbConfig.membershipCount ?? 1 }];
        return this;
      }

      if (params.includes('family-2') && fakeDbConfig.membershipFamilyId === null) {
        this.rows = [];
        return this;
      }

      this.rows = [{
        familyId: fakeDbConfig.membershipFamilyId ?? 'family-1',
        userId: 'user-1',
        userEmail: 'user1@test.dev',
        userName: 'User One',
        role: fakeDbConfig.role ?? 'member',
      }];
      return this;
    },
    orderBy() {
      return this;
    },
    for() { return this; },
    limit() {
      return this;
    },
    then(resolve: (value: unknown) => unknown, reject: (reason?: unknown) => unknown) {
      return Promise.resolve(this.rows).then(resolve, reject);
    },
  };
}

function createFakeDb() {
  let attempts = 0;
  return {
    execute: vi.fn(async () => ({ rows: [] as unknown[] })),
    transaction: vi.fn(async (callback) => callback(fakeDb)),
    chargeAttempt() {
      fakeDb.execute.mockResolvedValueOnce({ rows: [{ attempts: ++attempts, retry_ms: '1000' }] });
    },
    deletedItemIds: [] as number[],
    select: vi.fn((fields?: Record<string, unknown>) => createSelectBuilder(fields)),
    delete: vi.fn(() => ({
      where: (condition: unknown) => {
        const params = conditionParams(condition);
        const ids = params.filter((value): value is number => typeof value === 'number');
        fakeDb.deletedItemIds.push(...ids);
        return { returning: async () => ids.map((id) => ({ id })) };
      },
    })),
  };
}

vi.mock('drizzle-orm/node-postgres', () => ({
  drizzle: () => fakeDb,
}));

// The first load of the API takes seconds; keep it out of the first test's time limit.
beforeAll(() => import('../api/index.js'), 60_000);

describe('API stability hardening', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.NODE_ENV = 'development';
    process.env.DATABASE_URL = 'postgres://test';
    process.env.SUPABASE_URL = 'http://supabase.test';
    process.env.SUPABASE_ANON_KEY = 'anon-test-key';
    fakeDbConfig = {
      membershipCount: 1,
      membershipFamilyId: 'family-1',
      groceryItems: [
        { id: 1, name: 'Melk', familyId: 'family-1' },
        { id: 2, name: 'melk', familyId: 'family-1' },
        { id: 3, name: 'Brood', familyId: 'family-2' },
      ],
    };
    fakeDb = createFakeDb();
  });

  it('rejects cleanup-duplicates without familyId (#72)', async () => {
    const res = await request('POST', '/api/cleanup-duplicates', {});

    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ message: 'familyId is verplicht' });
  });

  it('rejects cleanup-duplicates for families the user does not belong to (#72)', async () => {
    fakeDbConfig.membershipFamilyId = null;

    const res = await request('POST', '/api/cleanup-duplicates', { familyId: 'family-2' });

    expect(res.statusCode).toBe(403);
    expect(res.body).toMatchObject({ message: 'Access denied: Not a member of this family' });
  });

  it('restricts development cleanup to administrators', async () => {
    const res = await request('POST', '/api/cleanup-duplicates', { familyId: 'family-1' });
    expect(res.statusCode).toBe(403);
    expect(fakeDb.delete).not.toHaveBeenCalled();
  });

  it('only removes matching pending copies in the requested family', async () => {
    fakeDbConfig.role = 'admin';
    fakeDbConfig.groceryItems!.push(
      { id: 4, name: 'Melk', familyId: 'family-1', notes: 'Lactosevrij' },
      { id: 5, name: 'Melk', familyId: 'family-1', completed: true },
      { id: 6, name: 'Melk', familyId: 'family-1', archivedAt: new Date() },
      { id: 7, name: 'Melk', familyId: 'family-2' },
    );
    const res = await request('POST', '/api/cleanup-duplicates', { familyId: 'family-1' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ duplicatesRemoved: 1, totalItemsAfter: 4 });
    expect(fakeDb.deletedItemIds).toEqual([2]);
    expect(fakeDb.transaction).toHaveBeenCalledOnce();
  });

  it('requires familyId when creating grocery items for multi-family users (#74)', async () => {
    fakeDbConfig.membershipCount = 2;

    const res = await request('POST', '/api/grocery-items', { name: 'Melk' });

    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({
      message: 'familyId is required when you belong to multiple families',
    });
  });

  it('rejects invalid join code format (#75)', async () => {
    const res = await request('POST', '/api/families/join', { code: 'ABC123' });

    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ message: 'Ongeldige familiecode' });
  });

  it('hides cleanup-duplicates in production (#72)', async () => {
    process.env.NODE_ENV = 'production';

    const res = await request('POST', '/api/cleanup-duplicates', { familyId: 'family-1' });

    expect(res.statusCode).toBe(404);
  });

  it('rate limits repeated join attempts (#75)', async () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      fakeDb.chargeAttempt();
      const res = await request('POST', '/api/families/join', { code: '123456' });
      expect(res.statusCode).toBe(404);
    }

    vi.resetModules();
    fakeDb.chargeAttempt();
    const blocked = await request('POST', '/api/families/join', { code: '123456' });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.body).toMatchObject({
      message: 'Too many join attempts. Please try again later.',
    });
  });
});
