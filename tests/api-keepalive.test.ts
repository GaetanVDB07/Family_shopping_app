import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const execute = vi.fn();
const deleteUser = vi.fn();

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { admin: { deleteUser } },
    from: () => ({
      select: () => ({
        limit: vi.fn(async () => ({ count: 0, data: null, error: null })),
      }),
    }),
  }),
}));

vi.mock('pg', () => ({
  Pool: vi.fn(function Pool() {
    return {
      on: vi.fn(),
    };
  }),
}));

vi.mock('drizzle-orm/node-postgres', () => ({
  drizzle: () => ({ execute }),
}));

async function requestKeepalive(options: {
  authorization?: string;
} = {}) {
  const { default: handler } = await import('../api/index.js');
  const req = {
    method: 'GET',
    url: '/api/cron/keepalive',
    headers: {
      host: 'localhost',
      ...(options.authorization !== undefined
        ? { authorization: options.authorization }
        : {}),
    },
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

describe('/api/cron/keepalive auth (#79)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    execute.mockReset();
    deleteUser.mockReset();
    process.env = {
      ...originalEnv,
      DATABASE_URL: 'postgres://test',
      SUPABASE_URL: 'http://supabase.test',
      SUPABASE_ANON_KEY: 'anon-test-key',
    };
    delete process.env.CRON_SECRET;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('returns 503 in production when CRON_SECRET is not configured', async () => {
    process.env.NODE_ENV = 'production';

    const res = await requestKeepalive();

    expect(res.statusCode).toBe(503);
    expect(res.body).toMatchObject({ ok: false, message: 'Keepalive not configured' });
    expect(execute).not.toHaveBeenCalled();
  });

  it('returns 401 in production when Authorization is missing or wrong', async () => {
    process.env.NODE_ENV = 'production';
    process.env.CRON_SECRET = 'cron-test-secret';

    const missing = await requestKeepalive();
    const wrong = await requestKeepalive({ authorization: 'Bearer wrong-secret' });

    expect(missing.statusCode).toBe(401);
    expect(missing.body).toMatchObject({ ok: false, message: 'Unauthorized' });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.body).toMatchObject({ ok: false, message: 'Unauthorized' });
    expect(execute).not.toHaveBeenCalled();
  });

  it('returns 200 in production with a valid Bearer token', async () => {
    process.env.NODE_ENV = 'production';
    process.env.CRON_SECRET = 'cron-test-secret';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
    execute.mockResolvedValue({ rows: [] });

    const res = await requestKeepalive({ authorization: 'Bearer cron-test-secret' });

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ ok: true, message: 'keepalive ok' });
    expect(JSON.stringify(execute.mock.calls[0])).toContain('select 1');
    expect(JSON.stringify(execute.mock.calls.at(-1))).toContain('DELETE FROM shopping_private.usage_totals');
  });

  it('still clears expired join attempts and flags a missing production deletion client', async () => {
    process.env.NODE_ENV = 'production';
    process.env.CRON_SECRET = 'cron-test-secret';
    const res = await requestKeepalive({ authorization: 'Bearer cron-test-secret' });
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ ok: false, message: 'Deletion retries not configured' });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(execute.mock.calls[1])).toContain('DELETE FROM shopping_private.join_attempts');
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it('allows unauthenticated access in development when CRON_SECRET is unset', async () => {
    process.env.NODE_ENV = 'development';

    const res = await requestKeepalive();

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ ok: true, message: 'keepalive ok' });
    expect(execute).toHaveBeenCalledOnce();
    expect(JSON.stringify(execute.mock.calls[0])).toContain('select 1');
  });

  it('requires Bearer auth in development when CRON_SECRET is set', async () => {
    process.env.NODE_ENV = 'development';
    process.env.CRON_SECRET = 'cron-test-secret';

    const unauthorized = await requestKeepalive();
    const authorized = await requestKeepalive({ authorization: 'Bearer cron-test-secret' });

    expect(unauthorized.statusCode).toBe(401);
    expect(authorized.statusCode).toBe(200);
    expect(authorized.body).toMatchObject({ ok: true, message: 'keepalive ok' });
  });

  it('only retries queued account deletions with authenticated cron and marks completed identities', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';
    process.env.NODE_ENV = 'development';
    await requestKeepalive();
    expect(execute).toHaveBeenCalledOnce();
    execute.mockClear();
    process.env.CRON_SECRET = 'cron-test-secret';
    execute.mockResolvedValueOnce({}).mockResolvedValueOnce({}).mockResolvedValueOnce({}).mockResolvedValueOnce({
      rows: [{ user_id: 'pending' }, { user_id: 'gone' }, { user_id: 'retry' }],
    });
    deleteUser.mockResolvedValueOnce({ error: null })
      .mockResolvedValueOnce({ error: { code: 'user_not_found' } })
      .mockResolvedValueOnce({ error: { code: 'service_unavailable' } });
    const result = await requestKeepalive({ authorization: 'Bearer cron-test-secret' });
    expect(result.statusCode).toBe(503);
    expect(result.body).toMatchObject({ ok: false });
    expect(deleteUser.mock.calls).toEqual([['pending'], ['gone'], ['retry']]);
    // One ping, two cleanups, one claim and two acknowledgements. The failed job remains pending.
    expect(execute).toHaveBeenCalledTimes(6);
  });
});
