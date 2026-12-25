import express from 'express';
import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: {
      getClaims: vi.fn(async () => ({
        data: null,
        error: { message: 'Invalid token' },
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
  }),
}));

async function callHandler(method: string, url: string, headers: Record<string, string> = {}) {
  const { default: handler } = await import('../api/index.js');
  const req = {
    method,
    url,
    headers: {
      host: 'localhost',
      ...headers,
    },
    body: undefined,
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

describe('API entry point integration', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.DATABASE_URL = 'postgres://test';
    process.env.SUPABASE_URL = 'http://supabase.test';
    process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  });

  it('responds on /api/ping without authentication', async () => {
    const res = await callHandler('GET', '/api/ping');

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it('returns 404 for unknown API routes', async () => {
    const res = await callHandler('GET', '/api/does-not-exist');

    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({ message: 'API route not found' });
  });

  it('has no endpoint for reading usage reports', async () => {
    expect((await callHandler('GET', '/api/usage')).statusCode).toBe(404);
  });

  it('requires authentication on protected routes', async () => {
    expect((await callHandler('POST', '/api/usage')).statusCode).toBe(401);
    expect((await callHandler('POST', '/api/client-errors')).statusCode).toBe(401);
    const res = await callHandler('GET', '/api/user/family');

    expect(res.statusCode).toBe(401);
    expect(res.body).toMatchObject({ message: 'No authorization token provided' });
  });

  it('rejects invalid bearer tokens', async () => {
    const res = await callHandler('GET', '/api/user/family', {
      authorization: 'Bearer invalid-token',
    });

    expect(res.statusCode).toBe(401);
    expect(res.body).toMatchObject({ message: 'Invalid or expired token' });
  });

  it('handles CORS preflight requests', async () => {
    const res = await callHandler('OPTIONS', '/api/grocery-items', {
      origin: 'http://localhost:5000',
    });

    expect(res.statusCode).toBe(200);
  });
});

describe('expressMiddleware adapter', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.DATABASE_URL = 'postgres://test';
    process.env.SUPABASE_URL = 'http://supabase.test';
    process.env.SUPABASE_ANON_KEY = 'anon-test-key';
  });

  it('skips only the start log for /api/ping through Express', async ({ onTestFinished }) => {
    const { expressMiddleware } = await import('../api/index.js');
    const app = express();
    app.use('/api', expressMiddleware);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    onTestFinished(() => log.mockRestore());

    const res = await request(app).get('/api/ping?probe=1');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });

    await request(app).get('/api/ping-extra').expect(404);
    expect(log.mock.calls.map(([line]) => JSON.parse(line))).toMatchObject([
      {
        message: 'api_request_completed', route: '/ping', status: 200,
        requestId: res.headers['x-request-id'], duration_ms: expect.any(Number),
      },
      { message: 'api_request_started', route: '/ping-extra' },
      { message: 'api_request_completed', route: '/ping-extra', status: 404 },
    ]);
  });
});
