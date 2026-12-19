import { test, expect } from '@playwright/test';
import { dmUser, openDm, sendDm } from './dm-fixture';
import { API, PW } from '../mobile/_helpers';

test.setTimeout(60_000);

test('DM unread bumps list row within 2s; opening chat clears it', async ({ page, request }) => {
  const stamp = crypto.randomUUID().replaceAll('-', '').slice(0, 14);
  const a = await dmUser(request, `dmunba${stamp}`);
  const b = await dmUser(request, `dmunbb${stamp}`);
  const dmCh = await openDm(request, a, b);
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(b.email);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('home-username')).toContainText(b.username);
  await page.goto('/dm', { waitUntil: 'networkidle' });
  const row = page.getByTestId(`dm-shell-row-${a.username}`);
  const badge = row.getByTestId(`dm-shell-badge-${a.username}`);
  await expect(row).toBeVisible();
  await expect(badge).toHaveCount(0);

  async function unreadCount() {
    const list = await request.get(`${API}/me/dms`, { headers: b.headers });
    await expect(list).toBeOK();
    const body = (await list.json()) as {
      items: Array<{ channelId: string; unreadCount: number }>;
    };
    return body.items.find((row) => row.channelId === dmCh)?.unreadCount;
  }
  const messageId = await sendDm(request, a, dmCh, 'unread me');
  await expect(badge).toHaveText('1', { timeout: 2000 });
  await expect(badge).toBeVisible();
  expect(await unreadCount()).toBe(1);

  await row.getByRole('button', { name: /대화 열기/ }).click();
  await expect(page).toHaveURL(`/dm/${a.id}`);
  await expect(page.getByTestId(`msg-${messageId}`)).toBeInViewport();
  await expect.poll(unreadCount, { timeout: 2000 }).toBe(0);
  await expect(row).toBeVisible();
  await expect(badge).toHaveCount(0);
});
