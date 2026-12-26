import { test, expect, type BrowserContext } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { API, ORIGIN, PW } from './mobile/_helpers';
import { verifiedSignup } from './verified-signup';

// 공개 첫 페이지(docs/tasks/080). `/`가 누구에게 무엇을 주는지와 정적 HTML의 내용을 확인한다.

async function signIn(context: BrowserContext): Promise<void> {
  const id = `${Date.now()}${Math.floor(Math.random() * 99999)}`;
  await verifiedSignup(context.request, {
    headers: { origin: ORIGIN },
    data: { email: `home-${id}@qufox.dev`, username: `home${id}`, password: PW },
  });
}

test('raw HTML already carries the content in every language', async ({ request }) => {
  const pages = {
    '/': [
      'Qufox는 앱과 웹 서비스를 만들고 운영합니다',
      'Qufox 메신저',
      '<dd>Qufox</dd>',
      'lang="ko"',
    ],
    '/en': [
      'Qufox makes and runs apps and web services',
      'Qufox Messenger',
      'lang="en"',
      'den.qufox.com/en"',
    ],
    '/ja': [
      'Qufoxはアプリとウェブサービスをつくっています',
      'Qufoxメッセンジャー',
      'lang="ja"',
      'den.qufox.com/ja"',
    ],
  };
  for (const [path, texts] of Object.entries(pages)) {
    const res = await request.get(path);
    expect(res.status()).toBe(200);
    const html = await res.text();
    for (const text of [
      ...texts,
      'href="/login"',
      'https://apps.apple.com/app/id6825101724',
      'https://den.qufox.com/',
      'href="https://coissue.com/"',
      'href="https://design.qufox.com/"',
      'href="#design"',
      'id="design"',
      'mailto:contact@qufox.com',
      '862-29-02130',
      `rel="canonical" href="https://qufox.com${path}"`,
    ])
      expect(html, `${path}: ${text}`).toContain(text);
    expect(html).not.toContain('id="root"');
    // 한국어 화면에서도 이름은 영문 Qufox 로만 쓴다.
    expect(html).not.toContain('큐폭스');
  }
});

test('robots.txt and sitemap.xml are real files', async ({ request }) => {
  const robots = await request.get('/robots.txt');
  expect(robots.headers()['content-type']).toContain('text/plain');
  expect(await robots.text()).toMatch(/^User-agent: \*/);
  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.headers()['content-type']).toContain('xml');
  expect(await sitemap.text()).toContain('<loc>https://qufox.com/en</loc>');
  expect(await sitemap.text()).toContain('<loc>https://qufox.com/ja</loc>');
});

test('a visitor never downloads the messenger', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', (r) => {
    // 빌드한 앱은 /assets/*.js, 개발 서버의 앱은 /src/main.tsx 에서 시작한다.
    if (/\/(assets|src)\/.*\.(js|tsx?)($|\?)/.test(r.url())) scripts.push(r.url());
  });
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL(/\/en$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Group chat, family/);
  await page.getByRole('link', { name: '日本語' }).click();
  await expect(page).toHaveURL(/\/ja$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/会話、家族/);
  await page.waitForLoadState('networkidle');
  expect(scripts).toEqual([]);
});

test('a signed-in user gets the messenger and never the home page', async ({ page, context }) => {
  await signIn(context);
  const roots: Promise<string>[] = [];
  page.on('response', (r) => {
    if (new URL(r.url()).pathname === '/' && r.ok()) roots.push(r.text());
  });
  await page.goto('/');
  await page.waitForURL(/\/dm(\/|$)/);
  const bodies = await Promise.all(roots);
  expect(bodies).toHaveLength(1);
  expect(bodies[0]).toContain('id="root"');
  // 영어 주소는 로그인해도 공유받은 그대로 열린다.
  await page.goto('/en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Group chat, family/);
});

test('a signed-in user following a link from another site still gets the messenger', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context);
  await page.goto('/');
  await page.waitForURL(/\/dm(\/|$)/);
  await context.route('http://elsewhere.example/', (route) =>
    route.fulfill({ contentType: 'text/html', body: `<a href="${baseURL}/">Qufox</a>` }),
  );
  await page.goto('http://elsewhere.example/');
  await page.getByRole('link', { name: 'Qufox' }).click();
  await page.waitForURL(/\/dm(\/|$)/);
});

test('an ended session shows the home page once, without looping', async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(context);
  await page.goto('/');
  await page.waitForURL(/\/dm(\/|$)/);
  await context.addCookies([
    { name: 'refresh_token', value: 'ended', url: API, httpOnly: true, sameSite: 'Strict' },
  ]);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/대화, 가족/);
  await expect(page).toHaveURL(`${baseURL}/`);
});

test('the messenger has its own address and never sends people in circles', async ({
  page,
  context,
  baseURL,
}) => {
  // 방문자가 메신저 주소를 열면 홈페이지로 간다.
  await page.goto('/app');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/대화, 가족/);
  await expect(page).toHaveURL(`${baseURL}/`);
  await signIn(context);
  await page.goto('/app');
  await page.waitForURL(/\/dm(\/|$)/);
  // 로그인 표시만 남고 세션은 사라진 브라우저: / → /app → / 에서 멈춘다.
  await context.clearCookies();
  const opened: string[] = [];
  page.on('request', (r) => {
    if (r.isNavigationRequest()) opened.push(new URL(r.url()).pathname);
  });
  await page.goto('/').catch(() => undefined);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/대화, 가족/);
  await expect(page).toHaveURL(`${baseURL}/`);
  await page.waitForLoadState('networkidle');
  expect(opened).toEqual(['/', '/app', '/']);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/대화, 가족/);
  await page.waitForLoadState('networkidle');
  expect(opened).toEqual(['/', '/app', '/', '/']);
});

test('other addresses still open the app', async ({ page }) => {
  await page.goto('/invite/no-such-invite');
  await expect(page.locator('#root')).toBeAttached();
  await expect(page).toHaveURL(/\/invite\/no-such-invite$/);
  await page.goto('/dm');
  await expect(page).toHaveURL(/\/login$/);
});

for (const colorScheme of ['dark', 'light'] as const)
  for (const path of ['/', '/en', '/ja'])
    test(`${path} ${colorScheme}: fits every width, reads well and works by keyboard`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.goto(path);
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
      for (const width of [360, 768, 1440]) {
        await page.setViewportSize({ width, height: width === 360 ? 640 : 900 });
        // 웹 글꼴이 오기 전에는 시스템 글꼴의 폭으로 줄이 나뉘므로 글꼴을 기다린 뒤 잰다.
        await page.evaluate(async () => {
          document.body.getBoundingClientRect(); // 배치를 끝내야 필요한 글꼴을 요청하기 시작한다.
          await document.fonts.ready;
        });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
        // 네 구역은 어느 폭에서나 같은 크기로 보인다.
        const sizes = await page.locator('.qf-showcase').evaluateAll((els) =>
          els.map((el) => ({
            width: Math.round(el.getBoundingClientRect().width),
            stage: Math.round(el.querySelector('.qf-device-stage')!.getBoundingClientRect().height),
          })),
        );
        expect(sizes).toHaveLength(4);
        expect(new Set(sizes.map((s) => JSON.stringify(s))).size).toBe(1);
        // 스크롤하지 않아도 바로가기 네 개가 모두 보인다.
        const last = await page.locator('.qf-hero__link').last().boundingBox();
        expect(last!.y + last!.height).toBeLessThanOrEqual(width === 360 ? 640 : 900);
      }
      const result = await new AxeBuilder({ page }).analyze();
      expect(result.violations, JSON.stringify(result.violations, null, 2)).toEqual([]);

      const links = page.locator('a[href]');
      const count = await links.count();
      for (let i = 0; i < count; i++) {
        await page.keyboard.press('Tab');
        await expect(links.nth(i)).toBeFocused();
      }
    });
