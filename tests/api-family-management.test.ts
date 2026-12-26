import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { request } from './helpers/api-request';

const supabaseAuthMocks = vi.hoisted(() => ({
  deleteUser: vi.fn(async () => ({ error: null })),
}));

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
      admin: {
        deleteUser: supabaseAuthMocks.deleteUser,
      },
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

let fakeDb: ReturnType<typeof createFakeDb>;

vi.mock('drizzle-orm/node-postgres', () => ({
  drizzle: () => fakeDb,
}));

type TestScenario = {
  promotionMissing?: boolean;
  currentInvite?: { id: string; codeExpiresAt: Date };
  membershipRole: 'admin' | 'member';
  counts: {
    otherAdmins: number;
    otherMembers: number;
    familyAdmins: number;
  };
  targetMember: {
    id: string;
    role: 'admin' | 'member';
    userId: string;
  };
};

let testScenario: TestScenario;

function defaultScenario(): TestScenario {
  return {
    membershipRole: 'admin',
    counts: {
      otherAdmins: 0,
      otherMembers: 0,
      familyAdmins: 1,
    },
    targetMember: {
      id: 'member-2',
      role: 'member',
      userId: 'user-2',
    },
  };
}

const conditionParams = (condition: any): unknown[] => new PgDialect().sqlToQuery(condition).params;

function familyIdFromParams(params: unknown[]) {
  return params.includes('family-2') ? 'family-2' : 'family-1';
}

function selectRowsFor(condition: any, isCountQuery: boolean) {
  const params = conditionParams(condition);

  if (isCountQuery) {
    const countsAdmins = params.includes('admin');
    const excludesCurrentUser = params.includes('user-1');

    if (countsAdmins && excludesCurrentUser) {
      return [{ value: testScenario.counts.otherAdmins }];
    }

    if (countsAdmins) {
      return [{ value: testScenario.counts.familyAdmins }];
    }

    return [{ value: testScenario.counts.otherMembers }];
  }

  const isFamilyCodeLookup = params.some(
    (param) => typeof param === 'string' && /^\d{6}$/.test(param),
  );
  if (isFamilyCodeLookup) {
    return testScenario.currentInvite ? [testScenario.currentInvite] : [];
  }

  const familyId = familyIdFromParams(params);
  const hasUserId = params.includes('user-1');
  const hasFamilyId = params.includes('family-1') || params.includes('family-2');

  if (hasUserId && !hasFamilyId) {
    return [{ familyId: 'family-1', role: 'admin' }];
  }

  if (params.includes(testScenario.targetMember.id)) {
    return [{
      id: testScenario.targetMember.id,
      familyId,
      userId: testScenario.targetMember.userId,
      userEmail: 'target@test.dev',
      userName: 'Target User',
      role: testScenario.targetMember.role,
      joinedAt: new Date('2026-01-01T00:00:00.000Z'),
    }];
  }

  if (hasUserId && hasFamilyId) {
    if (params.includes('admin') && testScenario.membershipRole !== 'admin') return [];
    return [{
      id: 'current-membership',
      familyId,
      userId: 'user-1',
      userEmail: 'user1@test.dev',
      userName: 'User One',
      role: testScenario.membershipRole,
      joinedAt: new Date('2026-01-01T00:00:00.000Z'),
    }];
  }

  return [{
    familyId,
    userId: 'user-1',
    userEmail: 'user1@test.dev',
    userName: 'User One',
    role: testScenario.membershipRole,
  }];
}

function createSelectBuilder(selectedFields: Record<string, unknown> = {}) {
  const isCountQuery = 'value' in selectedFields;

  return {
    rows: [] as any[],
    from() {
      return this;
    },
    where(condition: any) {
      this.rows = selectRowsFor(condition, isCountQuery);
      return this;
    },
    limit() {
      return Promise.resolve(this.rows);
    },
    for(lock: string) {
      fakeDb.locks.push(lock);
      return this;
    },
    orderBy() {
      return this;
    },
    then(resolve: any, reject: any) {
      return Promise.resolve(this.rows).then(resolve, reject);
    },
  };
}

function createFakeDb() {
  const insertCalls: any[] = [];
  const updateCalls: any[] = [];

  return {
    locks: [] as string[],
    execute: vi.fn(async () => ({ rows: [] as unknown[] })),
    deleteCalls: [] as unknown[][],
    insertCalls,
    updateCalls,
    select: vi.fn((fields?: Record<string, unknown>) => createSelectBuilder(fields)),
    insert: vi.fn(() => ({
      values: (values: any) => {
        insertCalls.push(values);
        return {
          onConflictDoNothing() { return this; },
          returning: vi.fn(async () => [{
            id: 'family-new',
            createdAt: new Date('2026-01-01T00:00:00.000Z'),
            ...values,
          }]),
        };
      },
    })),
    update: vi.fn(() => ({
      set: (values: any) => {
        updateCalls.push(values);
        return {
          where: () => ({
            returning: vi.fn(async () => values.role === 'admin' && testScenario.promotionMissing
              ? [] : [{ id: 'family-1', ...values }]),
          }),
        };
      },
    })),
    transaction: vi.fn(async (callback: (tx: ReturnType<typeof createFakeDb>) => Promise<unknown>) =>
      callback(fakeDb),
    ),
    delete: vi.fn(() => ({
      where: (condition: any) => {
        fakeDb.deleteCalls.push(conditionParams(condition));
        return { returning: vi.fn(async () => [{ familyId: 'family-1' }]) };
      },
    })),
  };
}

// The first load of the API takes seconds; keep it out of the first test's time limit.
beforeAll(() => import('../api/index.js'), 60_000);

describe('family management scoping', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.DATABASE_URL = 'postgres://test';
    process.env.SUPABASE_URL = 'http://supabase.test';
    process.env.SUPABASE_ANON_KEY = 'anon-test-key';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
    testScenario = defaultScenario();
    fakeDb = createFakeDb();
  });

  it('deletes the requested admin family', async () => {
    const res = await request('DELETE', '/api/family/details/family-2');

    expect(res.statusCode).toBe(200);
    expect(fakeDb.deleteCalls.at(-1)).toContain('family-2');
  });

  it('creates a family and adds the creator as admin member', async () => {
    const res = await request('POST', '/api/families', {
      name: 'Test Family',
    });

    expect(res.statusCode).toBe(201);
    expect(fakeDb.insertCalls[0]).toMatchObject({
      name: 'Test Family',
      createdBy: 'user-1',
    });
    expect(fakeDb.insertCalls[1]).toMatchObject({
      familyId: 'family-new',
      userId: 'user-1',
      userEmail: 'user1@test.dev',
      userName: 'User One',
      role: 'admin',
    });
  });

  it('allows a member to leave the requested family', async () => {
    testScenario.membershipRole = 'member';

    const res = await request('POST', '/api/family/leave', {
      familyId: 'family-2',
    });

    expect(res.statusCode).toBe(200);
    expect(fakeDb.deleteCalls.at(-1)).toEqual(expect.arrayContaining(['user-1', 'family-2']));
  });

  it('blocks the sole admin from leaving a family', async () => {
    testScenario.membershipRole = 'admin';
    testScenario.counts.otherAdmins = 0;

    const res = await request('POST', '/api/family/leave', {
      familyId: 'family-2',
    });

    expect(res.statusCode).toBe(403);
    expect(res.body).toMatchObject({
      message: expect.stringContaining('only admin'),
    });
    expect(fakeDb.deleteCalls).toHaveLength(0);
  });

  it('allows an admin to leave when another admin exists', async () => {
    testScenario.membershipRole = 'admin';
    testScenario.counts.otherAdmins = 1;

    const res = await request('POST', '/api/family/leave', {
      familyId: 'family-2',
    });

    expect(res.statusCode).toBe(200);
    expect(fakeDb.deleteCalls.at(-1)).toEqual(expect.arrayContaining(['user-1', 'family-2']));
  });

  it('removes a member only from the requested admin family', async () => {
    const res = await request('DELETE', '/api/family/members/member-2?familyId=family-2');

    expect(res.statusCode).toBe(200);
    expect(fakeDb.deleteCalls.at(-1)).toEqual(expect.arrayContaining(['member-2', 'family-2']));
    expect(fakeDb.transaction).toHaveBeenCalledOnce();
    expect(fakeDb.locks).toEqual(['update']);
    expect(fakeDb.updateCalls).toEqual([{
      code: expect.stringMatching(/^\d{6}$/),
      codeExpiresAt: expect.anything(),
    }]);
  });

  it('lets admins renew an invite and prevents renewal by other members', async () => {
    const body = { familyId: 'family-2' };
    const renewed = await request('POST', '/api/family/renew-invite', body);
    expect(renewed.statusCode).toBe(200);
    expect(renewed.body).toMatchObject({ code: expect.stringMatching(/^\d{6}$/), codeExpiresAt: expect.anything() });
    testScenario.membershipRole = 'member';
    const denied = await request('POST', '/api/family/renew-invite', body);
    expect(denied.statusCode).toBe(404);
    expect(fakeDb.updateCalls).toHaveLength(1);
  });

  it('locks the invitation before checking expiry and inserting membership', async () => {
    testScenario.currentInvite = { id: 'family-2', codeExpiresAt: new Date(0) };
    fakeDb.execute.mockResolvedValueOnce({ rows: [{ attempts: 1 }] });
    const expired = await request('POST', '/api/families/join', { code: '123456' });
    expect(expired.statusCode).toBe(404);
    expect(fakeDb.insertCalls).toHaveLength(0);
    testScenario.currentInvite.codeExpiresAt = new Date(Date.now() + 60_000);
    fakeDb.execute.mockResolvedValueOnce({ rows: [{ attempts: 2 }] });
    const valid = await request('POST', '/api/families/join', { code: '123456' });
    expect(valid.statusCode).toBe(200);
    expect(fakeDb.insertCalls).toHaveLength(1);
    expect(fakeDb.locks).toEqual(['update', 'update']);
  });

  it('omits email addresses from the grocery attribution response', async () => {
    const res = await request('GET', '/api/family/family-1/member-names');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ members: [{ userId: 'user-1', userName: 'User One' }] });
  });

  it('blocks removing the last admin from a family', async () => {
    testScenario.targetMember = {
      id: 'admin-2',
      role: 'admin',
      userId: 'user-2',
    };
    testScenario.counts.familyAdmins = 1;

    const res = await request('DELETE', '/api/family/members/admin-2?familyId=family-2');

    expect(res.statusCode).toBe(403);
    expect(res.body).toMatchObject({
      message: expect.stringContaining('last admin'),
    });
    expect(fakeDb.deleteCalls).toHaveLength(0);
  });

  it('allows removing an admin when another admin remains', async () => {
    testScenario.targetMember = {
      id: 'admin-2',
      role: 'admin',
      userId: 'user-2',
    };
    testScenario.counts.familyAdmins = 2;

    const res = await request('DELETE', '/api/family/members/admin-2?familyId=family-2');

    expect(res.statusCode).toBe(200);
    expect(fakeDb.deleteCalls.at(-1)).toEqual(expect.arrayContaining(['admin-2', 'family-2']));
  });

  it('renames the family when the user is admin', async () => {
    const res = await request('PATCH', '/api/family/details/family-2', {
      name: 'Updated Family Name',
    });

    expect(res.statusCode).toBe(200);
    expect(fakeDb.updateCalls).toContainEqual({ name: 'Updated Family Name' });
  });

  it('blocks renaming when the user is not an admin', async () => {
    testScenario.membershipRole = 'member';

    const res = await request('PATCH', '/api/family/details/family-2', {
      name: 'Updated Family Name',
    });

    expect(res.statusCode).toBe(404);
    expect(fakeDb.updateCalls).toHaveLength(0);
  });

  it('rejects an empty family name on rename', async () => {
    const res = await request('PATCH', '/api/family/details/family-2', {
      name: '   ',
    });

    expect(res.statusCode).toBe(400);
    expect(fakeDb.updateCalls).toHaveLength(0);
  });

  it('transfers admin role to another member', async () => {
    const res = await request('POST', '/api/family/transfer-admin', {
      familyId: 'family-2',
      memberId: 'member-2',
    });

    expect(res.statusCode).toBe(200);
    expect(fakeDb.updateCalls).toContainEqual({ role: 'member' });
    expect(fakeDb.locks).toEqual(['update']);
    expect(fakeDb.updateCalls[0]).toEqual({ role: 'admin' });
  });

  it('keeps the existing administrator if the promotion updates no rows', async () => {
    testScenario.promotionMissing = true;
    const res = await request('POST', '/api/family/transfer-admin', {
      familyId: 'family-2',
      memberId: 'member-2',
    });
    expect(res.statusCode).toBe(409);
    expect(fakeDb.updateCalls).toEqual([{ role: 'admin' }]);
  });

  it('blocks transfer when the user is not an admin', async () => {
    testScenario.membershipRole = 'member';

    const res = await request('POST', '/api/family/transfer-admin', {
      familyId: 'family-2',
      memberId: 'member-2',
    });

    expect(res.statusCode).toBe(404);
    expect(fakeDb.updateCalls).toHaveLength(0);
  });

  it('blocks transferring admin to yourself', async () => {
    testScenario.targetMember = {
      id: 'admin-membership',
      role: 'admin',
      userId: 'user-1',
    };

    const res = await request('POST', '/api/family/transfer-admin', {
      familyId: 'family-2',
      memberId: 'admin-membership',
    });

    expect(res.statusCode).toBe(400);
    expect(fakeDb.updateCalls).toHaveLength(0);
  });
});

describe('account deletion safeguards', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    supabaseAuthMocks.deleteUser.mockReset();
    supabaseAuthMocks.deleteUser.mockResolvedValue({ error: null });
    process.env = {
      ...originalEnv,
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://test',
      SUPABASE_URL: 'http://supabase.test',
      SUPABASE_ANON_KEY: 'anon-test-key',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
    };
    testScenario = defaultScenario();
    fakeDb = createFakeDb();
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('blocks account deletion when user is the only admin of a family with other members', async () => {
    testScenario.counts.otherAdmins = 0;
    testScenario.counts.otherMembers = 2;

    const res = await request('DELETE', '/api/user/account');

    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({
      message: expect.stringContaining('only admin'),
    });
    expect(fakeDb.deleteCalls).toHaveLength(0);
  });

  it('allows account deletion when the user is the sole family member', async () => {
    testScenario.counts.otherAdmins = 0;
    testScenario.counts.otherMembers = 0;

    const res = await request('DELETE', '/api/user/account');

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ message: 'Account deleted successfully' });
    expect(fakeDb.deleteCalls).toEqual([['family-1'], ['user-1']]);
    expect(supabaseAuthMocks.deleteUser).toHaveBeenCalledWith('user-1');
  });

  it('returns 503 in production when the service role key is missing (#80)', async () => {
    process.env.NODE_ENV = 'production';
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const res = await request('DELETE', '/api/user/account');

    expect(res.statusCode).toBe(503);
    expect(res.body).toMatchObject({
      message: expect.stringContaining('not available'),
    });
    expect(fakeDb.deleteCalls).toHaveLength(0);
    expect(supabaseAuthMocks.deleteUser).not.toHaveBeenCalled();
  });

  it('returns 202 after committing the retry job when Supabase identity deletion fails', async () => {
    process.env.NODE_ENV = 'production';
    supabaseAuthMocks.deleteUser.mockResolvedValue({
      error: { message: 'Auth delete failed' },
    });

    const res = await request('DELETE', '/api/user/account');

    expect(res.statusCode).toBe(202);
    expect(res.body).toMatchObject({ deletionPending: true });
    expect(fakeDb.deleteCalls).toEqual([['family-1'], ['user-1']]);
    expect(fakeDb.execute.mock.invocationCallOrder.at(-1)).toBeLessThan(
      supabaseAuthMocks.deleteUser.mock.invocationCallOrder[0],
    );
  });

  it('blocks new family creation while the identity is pending deletion', async () => {
    fakeDb.execute.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{}] });
    const res = await request('POST', '/api/families', { name: 'Test' });
    expect(res.statusCode).toBe(403);
    expect(fakeDb.insertCalls).toHaveLength(0);
  });

  it('allows deletion without service role in development (#80)', async () => {
    process.env.NODE_ENV = 'development';
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const res = await request('DELETE', '/api/user/account');

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ message: 'Account deleted successfully' });
    expect(fakeDb.deleteCalls).toEqual([['family-1'], ['user-1']]);
    expect(supabaseAuthMocks.deleteUser).not.toHaveBeenCalled();
  });

  it('does not delete families where another admin can manage remaining members', async () => {
    testScenario.counts.otherAdmins = 1;
    testScenario.counts.otherMembers = 2;

    const res = await request('DELETE', '/api/user/account');

    expect(res.statusCode).toBe(200);
    expect(fakeDb.deleteCalls.some((call) => call.includes('family-1'))).toBe(false);
  });
});
