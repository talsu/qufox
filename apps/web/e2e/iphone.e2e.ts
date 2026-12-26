import { test, expect } from '@playwright/test';
import { signupToken, bootstrapWorkspace, loginUI } from './mobile/_helpers';

test('iPhone WebKit: login, touch navigation, send and reload', async ({
  page,
  request,
  browserName,
}) => {
  test.setTimeout(60000);
  expect(browserName).toBe('webkit');
  const id = Date.now().toString(36);
  const email = `iphone-${id}@example.invalid`;
  const slug = `ios-${id}`;
  const token = await signupToken(request, email, `ios${id}`);
  await bootstrapWorkspace(request, token, { name: 'WebKit QA', slug, channels: ['general'] });
  await loginUI(page, email, slug);
  await expect(page.getByTestId('mobile-shell')).toBeVisible();
  // Desktop WebKit reports maxTouchPoints=0 even with emulated touch.
  // Confirm that a real, trusted touch event reaches the page instead.
  await page.evaluate(() =>
    document.addEventListener(
      'touchstart',
      (event) => {
        if (event.isTrusted && event.touches.length) document.body.dataset.touchSeen = 'yes';
      },
      { once: true },
    ),
  );
  expect(await page.evaluate(() => navigator.userAgent)).toContain('iPhone');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByTestId('mobile-topbar-menu').tap();
  await expect(page.locator('body')).toHaveAttribute('data-touch-seen', 'yes');
  await page.getByTestId('mobile-channel-general').tap();
  const message = `맥에서 확인 ${id}`;
  const input = page.getByTestId('mobile-msg-input');
  await input.tap();
  await input.fill(message);
  await page.getByTestId('mobile-composer-send').tap();
  await expect(input).toHaveValue('');
  const list = page.getByTestId('mobile-message-list');
  await expect(list).toContainText(message);
  await page.reload();
  await expect(list).toContainText(message);
  await page.getByTestId('mobile-tab-you').tap();
  await page.getByTestId('mobile-you-logout').tap();
  await page.getByTestId('mobile-logout-cancel').tap();
  await expect(page.getByTestId('mobile-logout-confirm')).toBeHidden();
  await page.getByTestId('mobile-you-logout').tap();
  await page.getByTestId('mobile-logout-submit').tap();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto(`/w/${slug}/general`);
  await expect(page.getByTestId('login-submit')).toBeVisible();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`iPhone WebKit: ${colorScheme} login layout survives rotation`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.addInitScript(() => localStorage.setItem('qufox:theme', 'system'));
    await page.goto('/login');
    await expect(page.getByTestId('login-email')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
    await page.getByTestId('login-email').fill('rotation@example.invalid');
    for (const [width, height] of [
      [375, 667],
      [844, 390],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expect(page.getByTestId('login-email')).toHaveValue('rotation@example.invalid');
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        .toBe(true);
      await page.getByTestId('login-submit').scrollIntoViewIfNeeded();
      await expect(page.getByTestId('login-submit')).toBeInViewport();
    }
  });
}
