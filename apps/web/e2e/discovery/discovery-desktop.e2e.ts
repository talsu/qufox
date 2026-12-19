import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(60_000);

test('desktop /discover lists PUBLIC workspaces + category chips filter', async ({
  browser,
  request,
}) => {
  const stamp = `${Date.now().toString(36)}x${test.info().workerIndex}`;
  const owner = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `dd-o-${stamp}@qufox.dev`, username: `ddo${stamp}`, password: PW },
  });
  const ownerToken = ((await owner.json()) as { accessToken: string }).accessToken;
  const viewer = await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `dd-v-${stamp}@qufox.dev`, username: `ddv${stamp}`, password: PW },
  });
  const viewerToken = ((await viewer.json()) as { accessToken: string }).accessToken;
  void viewerToken;

  const slug = `pub-${stamp}`;
  const created = await request.post(`${API}/workspaces`, {
    headers: { authorization: `Bearer ${ownerToken}`, origin: ORIGIN },
    data: {
      name: `Desktop ${slug}`,
      slug,
      visibility: 'PUBLIC',
      category: 'PROGRAMMING',
      description: 'Desktop test public ws',
    },
  });

  expect(created.status()).toBe(201);
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByTestId('login-email').fill(`dd-v-${stamp}@qufox.dev`);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await page.waitForURL('**/dm');
  await page.goto('/discover');

  await expect(page.getByTestId('discover-page')).toBeVisible();
  await expect(page.locator('[data-testid^="discover-card-"]').first()).toBeVisible();
  await page.getByTestId('discover-search').fill(slug);
  await expect(page.getByTestId(`discover-card-${slug}`)).toBeVisible();

  await page.getByTestId('discover-cat-PROGRAMMING').click();
  await expect(page.getByTestId(`discover-card-${slug}`)).toBeVisible();

  await page.getByTestId('discover-cat-GAMING').click();
  await expect(page.getByTestId(`discover-card-${slug}`)).toHaveCount(0);

  await context.close();
});
