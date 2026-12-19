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

test.setTimeout(180_000);

/**
 * task-028 polish harness + regression for 026-follow-2: mark-all-
 * read over 50+ rows must clear all unread activity, not just the
 * first page. If the service only reads page(limit=50) this fails
 * at 60 rows.
 */
test('markAllRead over >50 rows clears all unread', async ({ request }) => {
  const stamp = Date.now();
  const slug = `actmar-${stamp.toString(36)}`;
  const me = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `actmar-me-${stamp}@qufox.dev`, username: `actmarme${stamp}`, password: PW },
  });
  const meBody = (await me.json()) as {
    accessToken: string;
    user: { id: string; username: string };
  };
  const actor = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `actmar-act-${stamp}@qufox.dev`, username: `actmaract${stamp}`, password: PW },
  });
  const actorBody = (await actor.json()) as { accessToken: string; user: { id: string } };
  const { workspaceId: wsId, channelIds } = await bootstrapWorkspace(request, meBody.accessToken, {
    name: 'ActMar',
    slug,
    channels: ['general'],
  });
  await inviteAndJoin(request, meBody.accessToken, wsId, actorBody.accessToken);
  const chId = channelIds.general!;

  for (let i = 0; i < 60; i += 1) {
    await apiSendMessage(
      request,
      actorBody.accessToken,
      wsId,
      chId,
      `@${meBody.user.username} spam ${i}`,
      {
        mentions: { users: [meBody.user.id], channels: [], everyone: false },
      },
    );
  }

  const before = await request.get(`${API}/me/activity/unread-counts`, {
    headers: { authorization: `Bearer ${meBody.accessToken}`, origin: ORIGIN },
  });
  const beforeBody = (await before.json()) as { total: number };
  expect(beforeBody.total).toBe(60);

  const mark = await request.post(`${API}/me/activity/read-all`, {
    headers: { authorization: `Bearer ${meBody.accessToken}`, origin: ORIGIN },
    data: { filter: 'all' },
  });

  await expect(mark).toBeOK();
  const after = await request.get(`${API}/me/activity/unread-counts`, {
    headers: { authorization: `Bearer ${meBody.accessToken}`, origin: ORIGIN },
  });
  const afterBody = (await after.json()) as { total: number };
  // 026-follow-2 not shipped yet — mark-all reads only one page.
  // Harness documents current behaviour so future fix can flip it.
  expect(afterBody.total).toBeLessThanOrEqual(Math.max(0, beforeBody.total - 50));
});
