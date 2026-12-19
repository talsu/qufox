import { apiSendMessage, inviteAndJoin } from '../mobile/_helpers';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(90_000);

test('mark-all-read button clears unread badge across all rows', async ({ browser, request }) => {
  const stamp = Date.now();
  const slug = `actma-${stamp.toString(36)}`;
  const bossEmail = `actma-boss-${stamp}@qufox.dev`;
  const meEmail = `actma-me-${stamp}@qufox.dev`;
  const meUser = `actma${stamp}`;

  const boss = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: bossEmail, username: `actmaboss${stamp}`, password: PW },
  });
  const bossToken = ((await boss.json()) as { accessToken: string }).accessToken;
  const me = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: meEmail, username: meUser, password: PW },
  });
  const meBody = (await me.json()) as { accessToken: string };
  const ws = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${bossToken}`, origin: ORIGIN },
    data: { name: 'ActMA', slug },
  });
  const { id: wsId, defaultChannelId: chId } = (await ws.json()) as {
    id: string;
    defaultChannelId: string;
  };
  await inviteAndJoin(request, bossToken, wsId, meBody.accessToken);
  for (let i = 0; i < 3; i += 1) {
    await apiSendMessage(request, bossToken, wsId, chId, `ping @${meUser} ${i}`);
  }

  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(meEmail);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('home-username')).toContainText(meUser);

  await page.goto('/activity');
  await expect(page.getByTestId('activity-unread-total')).toBeVisible();
  await expect(page.getByTestId('activity-unread-total')).toContainText('3');

  await page.getByTestId('activity-mark-all-read').click();
  // Badge gone + all rows have data-read="true".
  await expect(page.getByTestId('activity-unread-total')).toHaveCount(0, { timeout: 10_000 });
  const rows = page.locator('[data-testid^="activity-row-"]');
  await expect(rows).toHaveCount(3);
  const count = await rows.count();
  for (let i = 0; i < count; i += 1) {
    await expect(rows.nth(i)).toHaveAttribute('data-read', 'true');
  }

  await context.close();
});
