import { API, apiSendMessage, bootstrapWorkspace, inviteAndJoin } from '../mobile/_helpers';
import { loginDesktop } from './_desktop';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(90_000);
test('server rail shows unread badge for other workspaces within 2s (task-018-E)', async ({
  browser,
  request,
}) => {
  const stamp = Date.now();
  const slugA = `rua-${stamp.toString(36)}`;
  const slugB = `rub-${stamp.toString(36)}`;

  const me = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `me-${stamp}@qufox.dev`, username: `me${stamp}`, password: PW },
  });
  const meToken = (await me.json()).accessToken as string;

  await bootstrapWorkspace(request, meToken, { name: 'WS-A', slug: slugA, channels: ['general'] });
  const { workspaceId: wsBId, channelIds } = await bootstrapWorkspace(request, meToken, {
    name: 'WS-B',
    slug: slugB,
    channels: ['general'],
  });

  const poster = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `poster-${stamp}@qufox.dev`, username: `poster${stamp}`, password: PW },
  });
  const posterToken = (await poster.json()).accessToken as string;
  await inviteAndJoin(request, meToken, wsBId, posterToken);

  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const badgesLoaded = page.waitForResponse(
    (r) => r.url().endsWith('/me/notification-badges') && r.ok(),
    { timeout: 8000 },
  );
  await loginDesktop(page, `me-${stamp}@qufox.dev`, slugA);
  await badgesLoaded;
  await expect(page.getByTestId(`ws-nav-${slugB}`)).toBeVisible();
  const badge = page.getByTestId(`ws-unread-${slugB}`);
  await expect(badge).toHaveCount(0);

  // Start the UI deadline at send time, not after the diagnostic API read.
  await Promise.all([
    apiSendMessage(
      request,
      posterToken,
      wsBId,
      channelIds.general,
      '안녕하세요 서버 rail unread 테스트',
    ),
    expect(badge.and(page.locator('[data-variant="unread"]'))).toHaveText('1', { timeout: 2000 }),
  ]);

  const badges = await request.get(`${API}/me/notification-badges`, {
    headers: { authorization: `Bearer ${meToken}` },
  });
  expect(badges.ok()).toBe(true);
  const { workspaces } = (await badges.json()) as {
    workspaces: { workspaceId: string; unreadCount: number; mentionCount: number }[];
  };
  expect(workspaces.find((item) => item.workspaceId === wsBId)).toMatchObject({
    unreadCount: 1,
    mentionCount: 0,
  });
});
