import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { admin, assertLocal, createShopper } from './local';

test('serializes offline creates, invite revocation, transfers and departures', async ({ request, baseURL }) => {
  assertLocal(baseURL);
  const users: string[] = [];
  async function shopper() {
    const { id: userId, headers } = await createShopper();
    users.push(userId);
    return {
      userId,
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
