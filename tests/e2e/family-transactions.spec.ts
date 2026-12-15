import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY } = process.env;
const loopback = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\/?$/;
if (!SUPABASE_URL || !loopback.test(SUPABASE_URL) || !SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_ANON_KEY) {
  throw new Error('The family transaction tests require a local Supabase instance.');
}
const auth = { persistSession: false, autoRefreshToken: false };
const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth });

test('serializes offline creates, invite revocation, transfers and departures', async ({ request, baseURL }) => {
  if (!baseURL || !loopback.test(baseURL)) throw new Error('A local test server is required.');
  const users: string[] = [];
  async function shopper() {
    const email = `family-test-${randomUUID()}@example.invalid`;
    const password = `Local-9!${randomUUID()}`;
    const { data: created, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    users.push(created.user.id);
    const client = createClient(SUPABASE_URL!, SUPABASE_ANON_KEY!, { auth });
    const session = await client.auth.signInWithPassword({ email, password });
    if (session.error) throw session.error;
    const headers = { Authorization: `Bearer ${session.data.session.access_token}` };
    return {
      userId: created.user.id,
      get: (path: string) => request.get(`/api/${path}`, { headers }),
      post: (path: string, data: object) => request.post(`/api/${path}`, { headers, data }),
      remove: (path: string) => request.delete(`/api/${path}`, { headers }),
    };
  }

  try {
    const owner = await shopper();
    const member = await shopper();
    const creation = await owner.post('families', { name: 'Transaction test' });
    expect(creation.status()).toBe(201);
    const { family: { id: familyId, code } } = await creation.json();
    expect((await member.post('families/join', { code })).status()).toBe(200);
    const details = await member.get(`family/details/${familyId}`);
    expect(details.status()).toBe(200);
    const body = await details.json();
    expect(body.code).toBe('');
    expect(body).not.toHaveProperty('codeExpiresAt');
    for (const profile of body.members) {
      expect(profile).not.toHaveProperty('userEmail');
    }
    const memberId = async () => {
      const { data, error } = await admin.from('family_members').select('id')
        .eq('family_id', familyId).eq('user_id', member.userId).single();
      if (error) throw error;
      return data.id;
    };

    const input = { name: 'Appels', familyId, completed: true, clientMutationId: randomUUID() };
    const [first, retry] = await Promise.all([
      member.post('grocery-items', input), member.post('grocery-items', input),
    ]);
    expect(first.status()).toBe(201);
    expect(retry.status()).toBe(201);
    const item = await first.json();
    expect(item.completed).toBe(true);
    expect((await retry.json()).id).toBe(item.id);
    const separate = await owner.post('grocery-items', input);
    expect(separate.status()).toBe(201);
    expect((await separate.json()).id).not.toBe(item.id);
    const { data: items } = await admin.from('grocery_items').select('id').eq('family_id', familyId);
    expect(items).toHaveLength(2);

    const removal = await owner.remove(`family/members/${await memberId()}?familyId=${familyId}`);
    expect(removal.status()).toBe(200);
    expect((await member.post('grocery-items', input)).status()).toBe(403);
    expect((await member.post('families/join', { code })).status()).toBe(404);
    const renewal = await owner.post('family/renew-invite', { familyId });
    expect(renewal.status()).toBe(200);
    const renewed = await renewal.json();
    expect((await member.post('families/join', { code: renewed.code })).status()).toBe(200);

    const target = await memberId();
    const [transfer, leave] = await Promise.all([
      owner.post('family/transfer-admin', { familyId, memberId: target }),
      member.post('family/leave', { familyId }),
    ]);
    // Either departure wins and transfer finds no target, or the new sole
    // administrator is forbidden to leave.
    expect([[404, 200], [200, 403]]).toContainEqual([transfer.status(), leave.status()]);
    const { data: admins } = await admin.from('family_members').select('user_id')
      .eq('family_id', familyId).eq('role', 'admin');
    expect(admins).toEqual([{ user_id: transfer.ok() ? member.userId : owner.userId }]);
  } finally {
    if (users.length) await admin.from('families').delete().eq('created_by', users[0]);
    for (const id of users) await admin.auth.admin.deleteUser(id);
  }
});
