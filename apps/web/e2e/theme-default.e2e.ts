import { test, expect } from '@playwright/test';

// 테마 기준: 고른 적이 없으면 다크, 고른 값(dark/light/system)은 그대로 따른다.
// 앱 스크립트를 막고 확인하므로 index.html 이 첫 화면 전에 정한 값만 본다.
const cases = [
  { saved: null, device: 'light', shown: 'dark' },
  { saved: 'light', device: 'dark', shown: 'light' },
  { saved: 'dark', device: 'light', shown: 'dark' },
  { saved: 'system', device: 'light', shown: 'light' },
  { saved: 'system', device: 'dark', shown: 'dark' },
] as const;

for (const { saved, device, shown } of cases) {
  test(`theme: saved ${saved ?? 'nothing'} on a ${device} device shows ${shown}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: device });
    await page.addInitScript((value) => {
      if (value) localStorage.setItem('qufox:theme', value);
    }, saved);
    const html = page.locator('html');

    await page.route('**/src/main.tsx*', (route) => route.abort());
    await page.goto('/login');
    await expect(html).toHaveAttribute('data-theme', shown);
    await expect(html).toHaveCSS('color-scheme', shown);

    await page.unroute('**/src/main.tsx*');
    await page.reload();
    await expect(page.getByTestId('login-submit')).toBeVisible();
    await expect(html).toHaveAttribute('data-theme', shown);
    await expect(html).toHaveCSS('color-scheme', shown);
    // 기본값은 화면에만 쓰고 저장하지 않는다.
    expect(await page.evaluate(() => localStorage.getItem('qufox:theme'))).toBe(saved);
  });
}
