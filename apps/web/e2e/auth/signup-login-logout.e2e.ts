import { test, expect } from '@playwright/test';
import { verifyEmail } from './verify-email';

const PW = 'Quanta-Beetle-Nebula-42!';

test('signup → home → reload keeps session → logout → redirect', async ({ page }) => {
  const stamp = Date.now();
  const email = `e2e-${stamp}@qufox.dev`;
  const username = `e2e${stamp}`;

  await page.goto('/signup');
  await page.getByTestId('signup-email').fill(email);
  await page.getByTestId('signup-username').fill(username);
  await page.getByTestId('signup-password').fill(PW);
  await page.getByTestId('signup-submit').click();
  // A premature confirmation must not unlock the app.
  await page.getByRole('button', { name: '이미 인증했어요' }).click();
  await expect(page.getByText(/아직 인증이 확인되지 않았습니다/)).toBeVisible();
  await verifyEmail(page, email);

  await expect(page.getByTestId('home-username')).toHaveText(username);
  const health = await page.request.get('http://localhost:43001/healthz');
  await expect(health).toBeOK();
  expect(await health.json()).toMatchObject({ status: 'ok' });

  // Reload — AuthProvider should call /auth/refresh and restore the session.
  await page.reload();
  await expect(page.getByTestId('home-username')).toHaveText(username);

  // Log out — should clear and bounce to /login.
  await page.getByTestId('logout-btn').click();
  await expect(page).toHaveURL(/\/login$/);

  // Going back to / shows the public home page, not the messenger.
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Qufox는/);
  await expect(page.getByTestId('home-username')).toHaveCount(0);
});
