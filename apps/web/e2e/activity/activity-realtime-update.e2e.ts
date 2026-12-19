import { apiSendMessage, inviteAndJoin } from '../mobile/_helpers';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(90_000);

test('topbar bell reflects new mention via WS dispatcher within seconds', async ({
  browser,
  request,
}) => {
  const stamp = Date.now();
  const slug = `actrt-${stamp.toString(36)}`;
  const bossEmail = `actrt-boss-${stamp}@qufox.dev`;
  const meEmail = `actrt-me-${stamp}@qufox.dev`;

  const boss = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: bossEmail, username: `actrtboss${stamp}`, password: PW },
  });
  const bossToken = ((await boss.json()) as { accessToken: string }).accessToken;
  const meUser = `actrt${stamp}`;
  const me = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: meEmail, username: meUser, password: PW },
  });
  const meBody = (await me.json()) as { accessToken: string };
  const ws = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${bossToken}`, origin: ORIGIN },
    data: { name: 'ActRT', slug },
  });
  const { id: wsId, defaultChannelId: chId } = (await ws.json()) as {
    id: string;
    defaultChannelId: string;
  };
  await inviteAndJoin(request, bossToken, wsId, meBody.accessToken);
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(meEmail);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('home-username')).toContainText(meUser);
  await page.goto(`/w/${slug}/general`);
  await expect(page.getByTestId('msg-input')).toBeVisible();

  // No badge yet.
  await expect(page.getByTestId('topbar-activity-badge')).toHaveCount(0);

  // Boss mentions me while I'm viewing the shell.
  await apiSendMessage(request, bossToken, wsId, chId, `urgent @${meUser}`);

  // Wait for badge to appear via dispatcher invalidation.
  await expect(page.getByTestId('topbar-activity-badge')).toBeVisible({ timeout: 10_000 });

  await context.close();
});
