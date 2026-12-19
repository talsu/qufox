import { verifiedSignup } from '../verified-signup';
import { test, expect } from '@playwright/test';

const PW = 'Quanta-Beetle-Nebula-42!';
const ORIGIN = 'http://localhost:45173';

test.setTimeout(60_000);

test('CreateWorkspacePage: PUBLIC toggle reveals category and requires description', async ({
  browser,
  request,
}) => {
  const stamp = Date.now();
  await verifiedSignup(request, {
    headers: { origin: ORIGIN },
    data: { email: `cp-${stamp}@qufox.dev`, username: `cp${stamp}`, password: PW },
  });

  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByTestId('login-email').fill(`cp-${stamp}@qufox.dev`);
  await page.getByTestId('login-password').fill(PW);
  await page.getByTestId('login-submit').click();
  await page.waitForURL('**/dm');
  await page.goto('/w/new');

  // PRIVATE: description is optional; only the category field is hidden.
  await expect(page.getByTestId('ws-description-field')).toContainText('선택');
  await expect(page.getByTestId('ws-category-field')).toHaveCount(0);
  await expect(page.getByTestId('ws-visibility-public')).not.toBeChecked();

  // PUBLIC: category appears and description becomes required.
  await page.getByTestId('ws-visibility-public').check();
  await expect(page.getByTestId('ws-category-field')).toBeVisible();
  await expect(page.getByTestId('ws-description-field')).toContainText('공개 시 필수');

  // Fill + submit.
  await page.getByTestId('ws-name').fill('Public Playground');
  await page.getByTestId('ws-slug').fill(`pub-${stamp.toString(36)}`);
  await page.getByTestId('ws-category').selectOption('PROGRAMMING');
  await page.getByTestId('ws-description').fill('Open Korean dev chat');
  await page.getByTestId('ws-create-submit').click();
  await page.waitForURL(/\/w\/pub-/);

  await context.close();
});
