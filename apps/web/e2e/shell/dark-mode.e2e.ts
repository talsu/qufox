import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(60_000);
test('dark mode toggle + reload persistence', async ({ page, request }) => {
  const stamp = Date.now();
  const slug = `dm-${stamp.toString(36)}`;
  const res = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `dm-${stamp}@qufox.dev`, username: `dm${stamp}`, password: PW },
  });
  const token = (await res.json()).accessToken as string;
  await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${token}`, origin: ORIGIN },
    data: { name: 'DM', slug },
  });

  await page.goto('/login');
  await page.getByTestId('login-email').fill(`dm-${stamp}@qufox.dev`);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}`));

  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: '테마: 다크' }).click();
  await page.getByRole('menuitemradio', { name: '라이트' }).click();
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(html).toHaveAttribute('data-theme', 'light');

  // Reload and verify persistence.
  await page.reload();
  await expect(html).toHaveAttribute('data-theme', 'light');

  // Keyboard: End picks the device theme, focus returns.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByRole('button', { name: '테마: 라이트' }).press('Enter');
  await expect(page.getByRole('menuitemradio', { name: '다크' })).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '테마: 기기 테마' })).toBeFocused();
  await expect(html).toHaveAttribute('data-theme-choice', 'system');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(html).toHaveAttribute('data-theme', 'light');

  // Settings: the same three choices, saved with the arrow keys.
  await page.goto('/settings/appearance');
  await expect(page.getByRole('radio', { name: '기기 테마' })).toBeChecked();
  await page.getByRole('radio', { name: '기기 테마' }).press('ArrowLeft');
  await expect(page.getByTestId('appearance-save-status')).toHaveText('저장됨');
  await expect(page.getByRole('radio', { name: '라이트' })).toBeChecked();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('radio', { name: '다크' })).toBeChecked();
  await expect(html).toHaveAttribute('data-theme', 'dark');
});
