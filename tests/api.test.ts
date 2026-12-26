import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { expressMiddleware } from '../api/index.js';
import { request as callApi } from './helpers/api-request';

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

process.env.SUPABASE_URL = 'http://supabase.test';
process.env.SUPABASE_ANON_KEY = 'anon-test-key';

const callHandler = (method: string, url: string, headers: Record<string, string> = {}) =>
  callApi(method, url, undefined, headers);

describe('API entry point integration', () => {
  it('returns 404 for unknown API routes', async () => {
    const res = await callHandler('GET', '/api/does-not-exist');

    expect(res.statusCode).toBe(404);
    expect(res.body).toEqual({ message: 'API route not found' });
  });

  it('requires authentication on protected routes', async () => {
    expect((await callHandler('POST', '/api/usage')).statusCode).toBe(401);
    expect((await callHandler('POST', '/api/client-errors')).statusCode).toBe(401);
    const res = await callHandler('GET', '/api/user/families');

    expect(res.statusCode).toBe(401);
    expect(res.body).toMatchObject({ message: 'No authorization token provided' });
  });

  it('rejects invalid bearer tokens', async () => {
    const res = await callHandler('GET', '/api/user/families', {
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
  it('skips only the start log for /api/ping through Express', async ({ onTestFinished }) => {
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
