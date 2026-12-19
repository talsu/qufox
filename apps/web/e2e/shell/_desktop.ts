import { expect, type Page } from '@playwright/test';
import { API, ORIGIN, PW } from '../mobile/_helpers';

export async function signupDesktop(page: Page, email: string, username: string) {
  await page.goto('/signup');
  await page.getByTestId('signup-email').fill(email);
  await page.getByTestId('signup-username').fill(username);
  await page.getByTestId('signup-password').fill(PW);
  await page.getByTestId('signup-submit').click();
  const refresh = page.getByRole('button', { name: '이미 인증했어요' });
  await expect(refresh).toBeVisible();
  const verified = await page.request.post(`${API}/auth/test-hooks/verify-email`, {
    headers: { origin: ORIGIN },
    data: { email },
  });
  expect(verified.ok()).toBe(true);
  await refresh.click();
  await expect(page.getByTestId('home-username')).toHaveText(username);
}

export async function loginDesktop(page: Page, email: string, slug: string) {
  await page.goto('/login');
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('home-username')).toBeVisible();
  await page.getByTestId(`ws-nav-${slug}`).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}$`));
  await page.getByTestId('channel-general').click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/general$`));
  await expect(page.getByTestId('channel-general')).toBeVisible();
}
