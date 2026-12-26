import { test, expect } from '@playwright/test';

test('unauthenticated root redirects to /login', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: '다시 만나서 반가워요' })).toBeVisible();
});
