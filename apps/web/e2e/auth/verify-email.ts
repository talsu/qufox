import { expect, type Page } from '@playwright/test';

export async function verifyEmail(page: Page, email: string) {
  await expect(page.getByRole('heading', { name: '이메일 인증이 필요합니다' })).toBeVisible();
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  await expect(page.getByTestId('home-username')).toHaveCount(0);
  const verified = await page.request.post('http://localhost:43001/auth/test-hooks/verify-email', {
    headers: { origin: 'http://localhost:45173' },
    data: { email },
  });
  await expect(verified).toBeOK();
  await page.getByRole('button', { name: '이미 인증했어요' }).click();
}
