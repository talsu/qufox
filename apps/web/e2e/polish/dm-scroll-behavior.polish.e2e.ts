import { test, expect } from '@playwright/test';
import { dmUser, openDm, sendDm } from './dm-fixture';
import { PW } from '../mobile/_helpers';

test.setTimeout(90_000);

/**
 * task-028 polish harness: DM chat obeys the same scroll contract
 * as regular channels — initial auto-scroll to bottom, history
 * prepend preserves the user's anchor (task-025 follow-4).
 * Browser-driven to exercise the MessageList useLayoutEffect.
 */
test('DM chat scrolls to bottom on mount; history prepend preserves anchor', async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const a = await dmUser(request, `dmsca${stamp}`);
  const b = await dmUser(request, `dmscb${stamp}`);
  const dmCh = await openDm(request, a, b);

  // History pages contain 50 rows. Alternate authors to stay within the
  // 20 sends/user and 40 sends/channel per 10-second DM windows.
  for (let i = 0; i < 55; i += 1) {
    if (i === 40) await new Promise((resolve) => setTimeout(resolve, 10_100));
    const text = i < 20 ? `older ${i}` : `seed ${String(i - 20).padStart(2, '0')}`;
    await sendDm(request, i % 2 === 0 ? a : b, dmCh, text);
  }

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/login', { waitUntil: 'networkidle' });
  await page.getByTestId('login-email').fill(a.email);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('home-username')).toContainText(a.username);
  await page.goto(`/dm/${b.id}`);
  await expect(page.getByTestId('dm-shell-root')).toBeVisible();
  const list = page.getByTestId('msg-list');
  await expect(list).toBeVisible();
  await expect(list.getByText('seed 34', { exact: true })).toBeInViewport();
  await expect
    .poll(() => list.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
    .toBeLessThanOrEqual(2);

  // Approach the <100px fetch threshold first so the virtualizer mounts
  // the anchor. After prepending, the same message must remain in view.
  await list.evaluate((el) => {
    el.scrollTop = 140;
  });
  const anchor = list.getByText('older 8', { exact: true });
  await expect(anchor).toBeInViewport();
  const history = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith(`/me/dms/${dmCh}/messages`) && url.searchParams.has('before');
  });
  await list.evaluate((el) => {
    el.scrollTop = 80;
  });
  expect((await history).ok()).toBe(true);
  await expect(list.getByText('older 0', { exact: true })).toBeAttached();
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(140);
  await expect(anchor).toBeInViewport();
});
