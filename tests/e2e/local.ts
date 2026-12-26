import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL = '', SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY } = process.env;
const loopback = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/;
// These tests create and delete accounts, so they must never reach a hosted project.
if (!loopback.test(SUPABASE_URL) || !SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_ANON_KEY) {
  throw new Error('E2E tests require local Supabase with its anon and service-role keys.');
}
const anonKey = SUPABASE_ANON_KEY;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
export const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, options);

export function assertLocal(baseURL: string | undefined) {
  if (!baseURL || !loopback.test(baseURL)) throw new Error('A local test server is required.');
}

/** Create a confirmed account and sign it in. The test deletes the account afterwards. */
export async function createShopper(name?: string) {
  const credentials = { email: `shopper-${randomUUID()}@example.invalid`, password: randomUUID() };
  const created = await admin.auth.admin.createUser({
    ...credentials, email_confirm: true, user_metadata: name ? { name } : undefined,
  });
  if (created.error) throw created.error;
  const { id } = created.data.user;
  const client = createClient(SUPABASE_URL, anonKey, options);
  const login = await client.auth.signInWithPassword(credentials);
  if (login.error) {
    await admin.auth.admin.deleteUser(id);
    throw login.error;
  }
  return { ...credentials, id, client, headers: { Authorization: `Bearer ${login.data.session.access_token}` } };
}
