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
      query: vi.fn(async () => undefined),
    };
  }),
}));

vi.mock('drizzle-orm/node-postgres', () => ({
  drizzle: () => ({
    select: vi.fn(() => ({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn(async () => []),
    })),
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        returning: vi.fn(async () => [{ id: 'family-new' }]),
      })),
    })),
    transaction: vi.fn(async (callback) => callback({
      insert: vi.fn(() => ({
        values: vi.fn(() => ({
          returning: vi.fn(async () => [{
            id: 'family-new',
            name: 'Valid Family',
            code: '123456',
            createdBy: 'user-1',
          }]),
        })),
      })),
    })),
  }),
}));

async function request(method: string, url: string, body?: unknown) {
  const { default: handler } = await import('../api/index.js');
  const req = {
    method,
    url,
    headers: {
      authorization: 'Bearer test-token',
      host: 'localhost',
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

describe('API payload validation (#84)', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.NODE_ENV = 'development';
    process.env.DATABASE_URL = 'postgres://test';
    process.env.SUPABASE_URL = 'http://supabase.test';
    process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  });

  it.each(['11other', '0', '-1', '1.2', '2147483648'])('rejects invalid item ID %s before accessing data', async (id) => {
    for (const method of ['PATCH', 'DELETE']) {
      const res = await request(method, '/api/grocery-items/' + id, { completed: true });
      expect(res.statusCode).toBe(400);
      expect(res.body).toEqual({ message: 'Invalid grocery item ID' });
    }
  });

  it.each([
    ['DELETE', '/api/family/details/family-1/extra'],
    ['DELETE', '/api/family/members/member-1/extra'],
    ['DELETE', '/api/grocery-items/delete-all/family-1/extra'],
    ['DELETE', '/api/grocery-items/10/extra'],
    ['PATCH', '/api/grocery-items/mark-all-completed/family-1/extra'],
    ['PATCH', '/api/grocery-items/10/extra'],
    ['POST', '/api/cron/keepalive'],
  ])('does not dispatch malformed %s %s', async (method, url) => {
    expect((await request(method, url)).statusCode).toBe(404);
  });

  it('rejects whitespace-only family names on create', async () => {
    const res = await request('POST', '/api/families', { name: '   ' });

    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ message: 'Familienaam is verplicht' });
  });

  it('rejects whitespace-only grocery item names on create', async () => {
    const res = await request('POST', '/api/grocery-items', {
      name: '   ',
      familyId: 'family-1',
    });

    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ message: 'Itemnaam is verplicht' });
  });

  it('rejects grocery updates with no mutable fields', async () => {
    const res = await request('PATCH', '/api/grocery-items/10', {
      familyId: 'family-1',
    });

    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ message: 'Geen geldige velden om bij te werken' });
  });

  it('rejects grocery notes over 200 characters', async () => {
    const res = await request('POST', '/api/grocery-items', {
      name: 'Melk',
      notes: 'n'.repeat(201),
      familyId: 'family-1',
    });

    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ message: 'Maximaal 200 tekens toegestaan' });
  });
});
