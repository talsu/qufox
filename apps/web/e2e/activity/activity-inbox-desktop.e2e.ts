import { apiSendMessage, inviteAndJoin } from '../mobile/_helpers';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(90_000);

test('desktop /activity shows mention row + click opens source + marks read', async ({
  browser,
  request,
}) => {
  // Parallel workers can start in the same millisecond.
  const stamp = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
  const slug = `act-${stamp}`;
  const bossEmail = `act-boss-${stamp}@qufox.dev`;
  const meEmail = `act-me-${stamp}@qufox.dev`;
  const meUser = `actme${stamp}`;

  const boss = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: bossEmail, username: `actboss${stamp}`, password: PW },
  });
  const bossToken = ((await boss.json()) as { accessToken: string }).accessToken;
  const me = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: meEmail, username: meUser, password: PW },
  });
  const meBody = (await me.json()) as { accessToken: string };

  const ws = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${bossToken}`, origin: ORIGIN },
    data: { name: 'Activity', slug },
  });
  const { id: wsId } = (await ws.json()) as { id: string };
  const channel = await request.post(`${API}/workspaces/${wsId}/channels`, {
    headers: { authorization: `Bearer ${bossToken}`, origin: ORIGIN },
    data: { name: 'reviews', type: 'TEXT' },
  });
  expect(channel.ok()).toBeTruthy();
  const { id: chId } = (await channel.json()) as { id: string };
  await inviteAndJoin(request, bossToken, wsId, meBody.accessToken);
  // Boss mentions me.
  const messageId = await apiSendMessage(
    request,
    bossToken,
    wsId,
    chId,
    `hey @${meUser} can you review?`,
  );

  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(meEmail);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('home-username')).toContainText(meUser);

  await page.goto('/activity');
  await expect(page.getByTestId('activity-page')).toBeVisible();
  const row = page.locator('[data-testid^="activity-row-mention:"]').first();
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute('data-kind', 'mention');
  await expect(row).toHaveAttribute('data-read', 'false');

  // Click row → should navigate and mark read.
  const [marked] = await Promise.all([
    page.waitForResponse(
      (res) => res.request().method() === 'POST' && /\/me\/activity\/[^/]+\/read$/.test(res.url()),
    ),
    page.waitForURL(`/w/${slug}/reviews?msg=${messageId}`, { timeout: 5000 }),
    row.click(),
  ]);
  expect(marked.ok()).toBeTruthy();
  const source = page.getByTestId('msg-list').getByTestId(`msg-${messageId}`);
  await expect(source).toBeInViewport();
  await expect(source).toContainText('can you review?');
  await expect(page).toHaveURL(`/w/${slug}/reviews`);

  // Return to /activity — row should now be read.
  await page.goto('/activity');
  const rowAfter = page.locator('[data-testid^="activity-row-mention:"]').first();
  await expect(rowAfter).toHaveAttribute('data-read', 'true');

  await context.close();
});
