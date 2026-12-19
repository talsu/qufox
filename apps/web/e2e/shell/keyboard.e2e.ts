import { loginDesktop } from './_desktop';
import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(60_000);
test('Ctrl+K quick switcher + Ctrl+Shift+K palette + Alt+ArrowDown cycles channels', async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const slug = `kbs-${stamp.toString(36)}`;
  const res = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `kbs-${stamp}@qufox.dev`, username: `kbs${stamp}`, password: PW },
  });
  const token = (await res.json()).accessToken as string;
  const ws = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${token}`, origin: ORIGIN },
    data: { name: 'KB', slug },
  });
  const wsId = (await ws.json()).id as string;
  for (const name of ['aa', 'bb', 'cc']) {
    const created = await request.post(`${API}/workspaces/${wsId}/channels`, {
      headers: { authorization: `Bearer ${token}`, origin: ORIGIN },
      data: { name, type: 'TEXT' },
    });
    expect(created.ok()).toBe(true);
  }

  await loginDesktop(page, `kbs-${stamp}@qufox.dev`, slug);

  // Open Ctrl+K quick switcher + Ctrl+Shift+K palette.
  await page.getByRole('link', { name: '# general 채널 열기' }).press('Control+k');
  await expect(page.getByTestId('quick-switcher-input')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('quick-switcher-input')).toBeHidden({ timeout: 2000 });

  await page.getByRole('link', { name: '# general 채널 열기' }).press('Control+Shift+k');
  await expect(page.getByTestId('palette-input')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('palette-input')).toBeHidden({ timeout: 2000 });

  // Go to the anchor channel for Alt+ArrowDown.
  await page.getByTestId('channel-aa').click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/aa`));

  // Wait for the channel body, not only the URL, before moving focus from the composer.
  await expect(page.getByTestId('msg-column-aa')).toBeVisible();
  await page.getByRole('link', { name: '# aa 채널 열기' }).press('Alt+ArrowDown');
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/bb`));
});
