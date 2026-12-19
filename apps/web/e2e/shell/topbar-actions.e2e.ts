import { loginDesktop } from './_desktop';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(60_000);
test('topbar search, pin panel toggle and Escape, and member toggle (task-018-B)', async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const slug = `topbar-${stamp.toString(36)}`;
  const res = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `topbar-${stamp}@qufox.dev`, username: `tb${stamp}`, password: PW },
  });
  const token = (await res.json()).accessToken as string;
  const ws = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${token}`, origin: ORIGIN },
    data: { name: 'Topbar', slug },
  });
  const wsId = (await ws.json()).id as string;
  const created = await request.post(`${API}/workspaces/${wsId}/channels`, {
    headers: { authorization: `Bearer ${token}`, origin: ORIGIN },
    data: { name: 'announcements', type: 'TEXT', topic: '공지 · 일반 대화' },
  });

  expect(created.ok()).toBe(true);
  await loginDesktop(page, `topbar-${stamp}@qufox.dev`, slug);
  await page.getByTestId('channel-announcements').click();

  const topicCell = page.locator('.qf-topbar__topic');
  await expect(topicCell).toHaveText('공지 · 일반 대화');

  // Inline topbar search — focus opens the dropdown (recents or
  // results), Escape collapses it. Input itself stays mounted.
  await page.getByTestId('topbar-search').click();
  await expect(page.getByTestId('search-dropdown')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('search-dropdown')).not.toBeVisible();

  const memberCol = page.getByTestId('member-column');
  await expect(memberCol).toBeVisible();
  await page.getByTestId('topbar-members-toggle').click();
  await expect(memberCol).not.toBeVisible();
  await page.getByTestId('topbar-members-toggle').click();
  await expect(memberCol).toBeVisible();

  const pin = page.getByTestId('topbar-pin');
  const panel = page.getByTestId('pin-panel');
  await pin.hover();
  await expect(pin).toBeEnabled();
  await expect(pin).toHaveAttribute('aria-expanded', 'false');
  await pin.click();
  await expect(panel).toBeVisible();
  await expect(pin).toHaveAttribute('aria-expanded', 'true');
  await pin.click();
  await expect(panel).toBeHidden();
  await pin.click();
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(pin).toHaveAttribute('aria-expanded', 'false');
  await expect(pin).toBeFocused();
});
