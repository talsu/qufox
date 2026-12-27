import { verifiedSignup } from './verified-signup';
import { test, expect } from '@playwright/test';

// 로그인 전에 고른 테마는 계정에서 직접 고른 테마가 없을 때 그대로 유지된다.
const PW = 'Quanta-Beetle-Nebula-42!';
const API = 'http://localhost:43001';
const ORIGIN = 'http://localhost:45173';

const cases = [
  { name: 'nothing chosen', browser: 'light', account: null, shown: 'light', stored: 'light' },
  { name: 'nothing chosen', browser: 'system', account: null, shown: 'light', stored: 'system' },
  { name: 'nothing chosen', browser: null, account: null, shown: 'dark', stored: null },
  {
    name: 'only density saved',
    browser: 'light',
    account: { density: 'COMPACT' },
    shown: 'light',
    stored: 'light',
  },
  {
    name: 'dark chosen',
    browser: 'light',
    account: { theme: 'DARK' },
    shown: 'dark',
    stored: 'dark',
  },
] as const;

for (const [i, { name, browser, account, shown, stored }] of cases.entries()) {
  test(`theme after login: account ${name}, browser ${browser ?? 'empty'} → ${shown}`, async ({
    page,
    request,
  }) => {
    const id = `tha${i}${Date.now().toString(36)}`;
    const email = `${id}@qufox.dev`;
    const signup = await verifiedSignup(request, {
      headers: { origin: ORIGIN },
      data: { email, username: id, password: PW },
    });
    const { accessToken } = (await signup.json()) as { accessToken: string };
    if (account) {
      const saved = await request.patch(`${API}/me/settings/appearance`, {
        headers: { authorization: `Bearer ${accessToken}`, origin: ORIGIN },
        data: account,
      });
      expect(saved.ok()).toBe(true);
    }

    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/login');
    await page.evaluate((v) => v && localStorage.setItem('qufox:theme', v), browser);
    await page.reload();
    await page.getByTestId('login-email').fill(email);
    await page.getByTestId('login-password').fill(PW);
    const settings = page.waitForResponse(
      (r) =>
        r.url().endsWith('/me/settings/appearance') && r.request().method() === 'GET' && r.ok(),
    );
    await page.getByTestId('login-submit').click();
    await (await settings).finished();

    // 새로 고친 뒤에도 같아야 한다.
    for (const again of [false, true]) {
      if (again) {
        const refetched = page.waitForResponse(
          (r) =>
            r.url().endsWith('/me/settings/appearance') && r.request().method() === 'GET' && r.ok(),
        );
        await page.reload();
        await (await refetched).finished();
      }
      // 응답이 화면에 반영되면 density 속성이 생긴다.
      await expect(page.locator('html')).toHaveAttribute('data-density', /cozy|compact/);
      await expect(page.locator('html')).toHaveAttribute('data-theme', shown);
      expect(await page.evaluate(() => localStorage.getItem('qufox:theme'))).toBe(stored);
    }
  });
}
