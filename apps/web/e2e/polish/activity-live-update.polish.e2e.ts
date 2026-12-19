import {
  API,
  ORIGIN,
  PW,
  apiSendMessage,
  bootstrapWorkspace,
  inviteAndJoin,
} from '../mobile/_helpers';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

test.setTimeout(90_000);

/**
 * task-028 polish harness: Activity inbox live-update. After a
 * mention + reaction + reply are posted, the recipient's
 * /me/activity feed returns all three within a single page.
 * Covers the UNION query correctness that the 026 dispatcher then
 * invalidates into the React Query cache.
 */
test('Activity inbox surfaces mention + reply + reaction rows', async ({ request }) => {
  const stamp = Date.now();
  const slug = `actlu-${stamp.toString(36)}`;
  const me = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `actlu-me-${stamp}@qufox.dev`, username: `actlume${stamp}`, password: PW },
  });
  const meBody = (await me.json()) as {
    accessToken: string;
    user: { id: string; username: string };
  };
  const actor = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `actlu-act-${stamp}@qufox.dev`, username: `actluact${stamp}`, password: PW },
  });
  const actorBody = (await actor.json()) as { accessToken: string; user: { id: string } };
  const { workspaceId: wsId, channelIds } = await bootstrapWorkspace(request, meBody.accessToken, {
    name: 'ActLu',
    slug,
    channels: ['general'],
  });
  await inviteAndJoin(request, meBody.accessToken, wsId, actorBody.accessToken);
  const chId = channelIds.general!;

  // Me posts a root.
  const rootId = await apiSendMessage(request, meBody.accessToken, wsId, chId, 'root by me');

  // Actor mentions me.
  await apiSendMessage(
    request,
    actorBody.accessToken,
    wsId,
    chId,
    `@${meBody.user.username} ping`,
    {
      mentions: { users: [meBody.user.id], channels: [], everyone: false },
    },
  );
  // Actor replies to my root.
  await apiSendMessage(request, actorBody.accessToken, wsId, chId, 'reply to you', {
    parentMessageId: rootId,
  });
  // Actor reacts to my root.
  const reaction = await request.post(`${API}/messages/${rootId}/reactions`, {
    headers: {
      authorization: `Bearer ${actorBody.accessToken}`,
      origin: ORIGIN,
      'idempotency-key': crypto.randomUUID(),
    },
    data: { emoji: '👍' },
  });
  await expect(reaction).toBeOK();

  const feed = await request.get(`${API}/me/activity?filter=all&limit=50`, {
    headers: { authorization: `Bearer ${meBody.accessToken}`, origin: ORIGIN },
  });
  expect(feed.ok()).toBeTruthy();
  const body = (await feed.json()) as { items: Array<{ kind: string }> };
  const kinds = new Set(body.items.map((i) => i.kind));
  expect(kinds.has('mention')).toBe(true);
  expect(kinds.has('reply')).toBe(true);
  expect(kinds.has('reaction')).toBe(true);
});
