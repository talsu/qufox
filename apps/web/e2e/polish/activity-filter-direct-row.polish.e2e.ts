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

test.setTimeout(60_000);

test('activity filter tabs return partitioned subsets', async ({ request }) => {
  const stamp = Date.now();
  const slug = `actfd-${stamp.toString(36)}`;
  const me = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `actfd-me-${stamp}@qufox.dev`, username: `actfdme${stamp}`, password: PW },
  });
  const meBody = (await me.json()) as {
    accessToken: string;
    user: { id: string; username: string };
  };
  const actor = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `actfd-act-${stamp}@qufox.dev`, username: `actfdact${stamp}`, password: PW },
  });
  const actorBody = (await actor.json()) as { accessToken: string; user: { id: string } };
  const { workspaceId: wsId, channelIds } = await bootstrapWorkspace(request, meBody.accessToken, {
    name: 'ActFd',
    slug,
    channels: ['general'],
  });
  await inviteAndJoin(request, meBody.accessToken, wsId, actorBody.accessToken);
  const chId = channelIds.general!;

  await apiSendMessage(request, actorBody.accessToken, wsId, chId, `@${meBody.user.username} hi`, {
    mentions: { users: [meBody.user.id], channels: [], everyone: false },
  });

  // A positive reply control prevents an empty result from passing every().
  const rootId = await apiSendMessage(request, meBody.accessToken, wsId, chId, 'my root');
  await apiSendMessage(request, actorBody.accessToken, wsId, chId, 'reply', {
    parentMessageId: rootId,
  });

  const mentions = await request.get(`${API}/me/activity?filter=mentions`, {
    headers: { authorization: `Bearer ${meBody.accessToken}`, origin: ORIGIN },
  });
  const mbody = (await mentions.json()) as { items: Array<{ kind: string }> };
  expect(mbody.items.every((i) => i.kind === 'mention')).toBe(true);
  expect(mbody.items.length).toBeGreaterThanOrEqual(1);

  const replies = await request.get(`${API}/me/activity?filter=replies`, {
    headers: { authorization: `Bearer ${meBody.accessToken}`, origin: ORIGIN },
  });
  const rbody = (await replies.json()) as { items: Array<{ kind: string }> };
  expect(rbody.items.length).toBeGreaterThanOrEqual(1);
  expect(rbody.items.every((i) => i.kind === 'reply')).toBe(true);
});
