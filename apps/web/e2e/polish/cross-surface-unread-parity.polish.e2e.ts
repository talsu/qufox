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
 * task-028 polish harness: a single mention event should show up
 * in three places for the recipient — Activity unread-counts
 * (total / mentions), workspace unread-totals, and the channel's
 * unread summary. Cross-surface parity catches drift between the
 * dispatcher's invalidations and the server's materialised counts.
 */
test('mention event updates Activity + workspace totals + channel unread in sync', async ({
  request,
}) => {
  const stamp = Date.now();
  const slug = `cspar-${stamp.toString(36)}`;
  const me = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `cspar-me-${stamp}@qufox.dev`, username: `csparme${stamp}`, password: PW },
  });
  const meBody = (await me.json()) as {
    accessToken: string;
    user: { id: string; username: string };
  };
  const actor = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `cspar-act-${stamp}@qufox.dev`, username: `csparact${stamp}`, password: PW },
  });
  const actorBody = (await actor.json()) as { accessToken: string; user: { id: string } };
  const { workspaceId: wsId, channelIds } = await bootstrapWorkspace(request, meBody.accessToken, {
    name: 'CSPar',
    slug,
    channels: ['general'],
  });
  await inviteAndJoin(request, meBody.accessToken, wsId, actorBody.accessToken);
  const chId = channelIds.general!;

  await apiSendMessage(
    request,
    actorBody.accessToken,
    wsId,
    chId,
    `@${meBody.user.username} single mention`,
    {
      mentions: { users: [meBody.user.id], channels: [], everyone: false },
    },
  );

  const activity = await request.get(`${API}/me/activity/unread-counts`, {
    headers: { authorization: `Bearer ${meBody.accessToken}`, origin: ORIGIN },
  });
  const activityBody = (await activity.json()) as { total: number; mentions: number };
  expect(activityBody.mentions).toBeGreaterThanOrEqual(1);

  expect(activityBody.total).toBeGreaterThanOrEqual(1);
  const totals = await request.get(`${API}/me/unread-totals`, {
    headers: { authorization: `Bearer ${meBody.accessToken}`, origin: ORIGIN },
  });
  await expect(totals).toBeOK();
  const workspaceCounts = (await totals.json()) as {
    totals: Array<{ workspaceId: string; unreadCount: number; mentionCount: number }>;
  };
  const workspace = workspaceCounts.totals.find((item) => item.workspaceId === wsId);
  expect(workspace?.mentionCount).toBe(activityBody.mentions);

  const channelSummary = await request.get(`${API}/workspaces/${wsId}/unread-summary`, {
    headers: { authorization: `Bearer ${meBody.accessToken}`, origin: ORIGIN },
  });
  const chBody = (await channelSummary.json()) as {
    channels: Array<{ channelId: string; unreadCount: number; hasMention: boolean }>;
  };
  const row = chBody.channels.find((c) => c.channelId === chId);
  expect(workspace?.unreadCount).toBe(row?.unreadCount);
  expect(row?.hasMention).toBe(true);
  expect(row?.unreadCount).toBeGreaterThanOrEqual(1);
});
