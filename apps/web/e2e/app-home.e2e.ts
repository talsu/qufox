import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { API, ORIGIN, PW } from './mobile/_helpers';
import { verifiedSignup } from './verified-signup';

// 메신저의 첫 주소 `/app`(docs/tasks/080). 운영의 `/`는 다른 저장소(talsu/qufox-home)의 홈페이지다.

async function signIn(context: BrowserContext): Promise<void> {
  const id = `${Date.now()}${Math.floor(Math.random() * 99999)}`;
  await verifiedSignup(context.request, {
    headers: { origin: ORIGIN },
    data: { email: `home-${id}@qufox.dev`, username: `home${id}`, password: PW },
  });
}

function openedDocuments(page: Page): string[] {
  const opened: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (r.isNavigationRequest()) opened.push(url.pathname + url.search);
  });
  return opened;
}

test('a visitor at /app is handed to the home page', async ({ page }) => {
  await page.route('**/?home', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>home page</h1>' }),
  );
  await page.goto('/app').catch(() => undefined);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('home page');
});

test('without a home page in front, a visitor stops at /login instead of looping', async ({
  page,
}) => {
  const opened = openedDocuments(page);
  await page.goto('/app').catch(() => undefined);
  await expect(page).toHaveURL(/\/login$/);
  await page.waitForLoadState('networkidle');
  expect(opened).toEqual(['/app', '/?home']);
});

test('a signed-in user gets the messenger, and an ended session leaves it once', async ({
  page,
  context,
}) => {
  await signIn(context);
  await page.goto('/app');
  await page.waitForURL(/\/dm(\/|$)/);
  expect(await page.evaluate(() => localStorage.getItem('qufox:signed-in'))).toBe('1');
  await context.addCookies([
    { name: 'refresh_token', value: 'ended', url: API, httpOnly: true, sameSite: 'Strict' },
  ]);
  const opened = openedDocuments(page);
  await page.goto('/app').catch(() => undefined);
  await expect(page).toHaveURL(/\/login$/);
  await page.waitForLoadState('networkidle');
  expect(opened).toEqual(['/app', '/?home']);
  // 표시가 남으면 홈페이지가 다시 이리로 보낸다.
  expect(await page.evaluate(() => localStorage.getItem('qufox:signed-in'))).toBeNull();
});

test('other addresses open the app where they are', async ({ page }) => {
  await page.goto('/invite/no-such-invite');
  await expect(page.locator('#root')).toBeAttached();
  await expect(page).toHaveURL(/\/invite\/no-such-invite$/);
  await page.goto('/dm');
  await expect(page).toHaveURL(/\/login$/);
});
