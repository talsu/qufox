import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';

test.setTimeout(60_000);

test('keyboard-only: signup → workspace → channel flow', async ({ page }) => {
  const stamp = Date.now();
  const slug = `kb-${stamp.toString(36)}`;
  await page.goto('/signup');
  await expect(page.getByTestId('signup-email')).toBeVisible();
  // Reach each field by keyboard, not by targeting the input directly.
  await page.keyboard.press('Tab');
  await page.keyboard.type(`kb-${stamp}@qufox.dev`);
  await page.keyboard.press('Tab');
  await page.keyboard.type(`kb${stamp}`);
  await page.keyboard.press('Tab');
  await page.keyboard.type(PW);
  await page.keyboard.press('Enter');
  const verify = page.getByRole('button', { name: '이미 인증했어요' });
  await expect(verify).toBeVisible();
  const verified = await page.request.post('http://localhost:43001/auth/test-hooks/verify-email', {
    data: { email: `kb-${stamp}@qufox.dev` },
    headers: { origin: 'http://localhost:45173' },
  });
  expect(verified.ok()).toBeTruthy();
  async function tabTo(field: ReturnType<typeof page.getByTestId>) {
    await expect(field).toBeVisible();
    for (let n = 0; n < 18; n++) {
      if (await field.evaluate((el) => document.activeElement === el)) return;
      await page.keyboard.press('Tab');
    }
    await expect(field).toBeFocused();
  }
  await tabTo(verify);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('home-username')).toBeVisible();

  // Navigate to /w/new and create a workspace via keyboard.
  await page.goto('/w/new');
  await tabTo(page.getByTestId('ws-name'));
  await page.keyboard.type('KBWs');
  await page.keyboard.press('Tab');
  await page.keyboard.type(slug);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/w/${slug}`));
});
