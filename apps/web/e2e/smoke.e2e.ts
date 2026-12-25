import { test, expect } from '@playwright/test';

test('login page is reachable from the public home page', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: '로그인' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: '다시 만나서 반가워요' })).toBeVisible();
});
