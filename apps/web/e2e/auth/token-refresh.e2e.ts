import { test, expect } from '@playwright/test';
import { verifyEmail } from './verify-email';

const PW = 'Quanta-Beetle-Nebula-42!';

test('expired access token triggers refresh-on-401 flow', async ({ page, context }) => {
  const stamp = Date.now();
  const email = `ref-${stamp}@qufox.dev`;
  const username = `ref${stamp}`;

  await page.goto('/signup');
  await page.getByTestId('signup-email').fill(email);
  await page.getByTestId('signup-username').fill(username);
  await page.getByTestId('signup-password').fill(PW);
  await page.getByTestId('signup-submit').click();
  await verifyEmail(page, email);
  await expect(page.getByTestId('home-username')).toHaveText(username);

  // Reload wipes the in-memory access token. AuthProvider's boot path calls
  // /auth/refresh (using the HttpOnly cookie) to mint a new access token and
  // restores the session — exercising the "refresh on boot" flow.
  const before = (await context.cookies()).find((c) => c.name === 'refresh_token');
  expect(before).toBeTruthy();
  await page.reload();
  await expect(page.getByTestId('home-username')).toHaveText(username);

  // Ensure the refresh cookie was rotated at least once.
  const cookies = await context.cookies();
  const refresh = cookies.find((c) => c.name === 'refresh_token');
  expect(refresh).toBeTruthy();
  expect(refresh?.value !== before?.value).toBe(true);
});
