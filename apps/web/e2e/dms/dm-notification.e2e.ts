import { inviteAndJoin } from '../mobile/_helpers';
import { becomeFriends } from './_helpers';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(90_000);

test('DM message surfaces in recipient /dms list', async ({ request }) => {
  const stamp = Date.now();
  const slug = `dmn-${stamp.toString(36)}`;

  const a = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `dmn-a-${stamp}@qufox.dev`, username: `dmna${stamp}`, password: PW },
  });
  const aBody = (await a.json()) as { accessToken: string; user: { id: string } };
  const b = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `dmn-b-${stamp}@qufox.dev`, username: `dmnb${stamp}`, password: PW },
  });
  const bBody = (await b.json()) as { accessToken: string; user: { id: string } };

  const ws = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${aBody.accessToken}`, origin: ORIGIN },
    data: { name: 'DMN', slug },
  });
  await expect(ws).toBeOK();
  const wsId = ((await ws.json()) as { id: string }).id;
  await inviteAndJoin(request, aBody.accessToken, wsId, bBody.accessToken);
  await becomeFriends(request, aBody.accessToken, bBody.accessToken, `dmnb${stamp}`);

  const dm = await request.post(`${API}/me/dms`, {
    headers: { authorization: `Bearer ${aBody.accessToken}`, origin: ORIGIN },
    data: { userId: bBody.user.id },
  });
  await expect(dm).toBeOK();
  const dmCh = (await dm.json()) as { channelId: string };

  const nonce = crypto.randomUUID();
  const sent = await request.post(`${API}/me/dms/${dmCh.channelId}/messages`, {
    headers: {
      authorization: `Bearer ${aBody.accessToken}`,
      origin: ORIGIN,
      'idempotency-key': nonce,
    },
    data: { nonce, content: 'ping via dm' },
  });

  await expect(sent).toBeOK();

  // B should see the DM in their list with unread = 1.
  const list = await request.get(`${API}/me/dms`, {
    headers: { authorization: `Bearer ${bBody.accessToken}`, origin: ORIGIN },
  });
  expect(list.ok()).toBeTruthy();
  const listBody = (await list.json()) as {
    items: Array<{ channelId: string; unreadCount: number; lastMessagePreview: string | null }>;
  };
  const row = listBody.items.find((i) => i.channelId === dmCh.channelId);
  expect(row).toBeTruthy();
  expect(row!.unreadCount).toBeGreaterThanOrEqual(1);
  expect(row!.lastMessagePreview).toContain('ping via dm');
});
