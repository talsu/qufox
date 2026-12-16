// Run from apps/web after building shared-types and API. No live server or user profile.
import { chromium } from '@playwright/test';
import { build } from 'vite';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
const api = createRequire(new URL('../../../api/package.json', import.meta.url));
const { PasskeyService } = api('./dist/auth/passkey.service');
const { AuthService } = api('./dist/auth/auth.service');
const { AuthController } = api('./dist/auth/auth.controller');
const { buildSsoApp } = api('./dist/oidc/oidc-interaction');
const request = api('supertest');
const origin = 'https://app.example.test',
  sso = 'https://sso.example.test';
Object.assign(process.env, {
  PASSKEY_WEB_ORIGIN: origin,
  PASSKEY_RP_ID: 'example.test',
  SSO_ISSUER: sso,
});
const user = {
  id: randomUUID(),
  username: 'fixture',
  email: 'fixture@example.test',
  createdAt: new Date(),
  emailVerified: true,
  passwordHash: 'fixture',
};
const store = new Map();
let key = null,
  sessions = 0,
  finished = 0;
const db = {
  user: { findUnique: async () => user },
  passkey: {
    findUnique: async () => key,
    create: async ({ data }) => {
      assert(!key);
      key = data;
    },
    updateMany: async ({ data }) => {
      Object.assign(key, data);
      return { count: 1 };
    },
    deleteMany: async ({ where }) => {
      assert.equal(where.recoveryHash, key.recoveryHash);
      key = null;
      return { count: 1 };
    },
  },
};
const redis = {
  set: async (k, v) => store.set(k, v),
  getdel: async (k) => {
    const v = store.get(k);
    store.delete(k);
    return v;
  },
};
const password = 'Synthetic-fixture-123!';
const passwords = { verify: async (_, pw) => pw === password },
  rate = { enforce: async () => {} };
const passkeys = new PasskeyService(db, redis, passwords, rate);
const auth = new AuthService(
  { findByEmail: async () => user, updateLoginSuccess: async () => {} },
  passwords,
  {
    signAccess: () => randomUUID(),
    issueRefreshForNewSession: async () => {
      sessions++;
      return { raw: randomUUID() };
    },
  },
  rate,
  {},
  passkeys,
);
const controller = new AuthController(auth, passkeys, {}, {}, rate);
const app = buildSsoApp(
  {
    interactionDetails: async () => ({
      uid: 'test',
      prompt: { name: 'login' },
      params: { client_id: 'fixture' },
    }),
    interactionFinished: async (_, res, result) => {
      assert.equal(result.login.accountId, user.id);
      finished++;
      res.send('approved');
    },
    callback: () => () => {},
  },
  auth,
  async () => true,
);
const entry = process.cwd() + '/passkey-entry.jsx';
const bundle = await build({
  configFile: false,
  logLevel: 'error',
  esbuild: { jsx: 'automatic' },
  plugins: [
    {
      name: 'fixture',
      resolveId: (id) => (id === entry ? entry : null),
      load: (id) =>
        id === entry
          ? `
 import {createRoot} from 'react-dom/client';
 import {MemoryRouter,Routes,Route} from 'react-router-dom';
 import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
 import {AuthProvider} from './src/features/auth/AuthProvider';
 import {LoginPage} from './src/features/auth/LoginPage';
 import {PasskeySettings} from './src/features/settings/PasskeySettings';
 createRoot(document.querySelector('main')).render(location.pathname==='/settings'?<PasskeySettings verified/>:<QueryClientProvider client={new QueryClient()}><AuthProvider><MemoryRouter initialEntries={['/login']}><Routes><Route path='/login' element={<LoginPage/>}/><Route path='/' element={<p>signed in</p>}/></Routes></MemoryRouter></AuthProvider></QueryClientProvider>);
 `
          : null,
    },
  ],
  build: { write: false, rollupOptions: { input: entry, output: { inlineDynamicImports: true } } },
});
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  await page.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    if (url.origin === sso) {
      const res = await request(app)
        [req.method().toLowerCase()](path)
        .type('form')
        .send(req.postData() ?? '');
      return route.fulfill({ status: res.status, contentType: 'text/html', body: res.text });
    }
    if (url.origin !== origin) return route.abort();
    if (path === '/entry.js')
      return route.fulfill({
        contentType: 'text/javascript',
        body: bundle.output.find((o) => o.type === 'chunk').code,
      });
    if (!path.startsWith('/api/'))
      return route.fulfill({
        contentType: 'text/html',
        body: '<main></main><script type="module" src="/entry.js"></script>',
      });
    if (path.endsWith('/refresh')) return route.fulfill({ status: 401 });
    const context = { headers: { origin } },
      res = { cookie() {}, setHeader() {} };
    const body = req.postDataJSON();
    const step = path.split('/').pop();
    let result;
    if (path === '/api/auth/login') result = await controller.login(body, context, res);
    else if (step === 'login') result = await controller.passkeyLogin(body, context, res);
    else if (step === 'passkey') result = await controller.passkeyStatus(user);
    else if (['enroll', 'register', 'activate'].includes(step))
      result = await controller[step](user, context, body);
    else return route.abort();
    return route.fulfill({ json: result });
  });
  await page.goto(origin + '/settings');
  await page.getByLabel('패스키 등록용 현재 비밀번호').fill(password);
  await page.getByText('패스키 등록', { exact: true }).click();
  const code = await page.locator('code').innerText();
  assert(!key);
  await page.getByLabel('저장한 복구 코드 확인').fill(code);
  await page.getByText('패스키 확인 및 활성화').click();
  await page.getByText('패스키 사용 중').waitFor();
  assert(key);
  async function login() {
    await page.goto(origin + '/login');
    await page.getByTestId('login-email').fill(user.email);
    await page.getByTestId('login-password').fill(password);
    await page.getByTestId('login-submit').click();
    await page.getByText('패스키로 인증').waitFor();
  }
  await login();
  assert.equal(sessions, 0);
  await page.getByText('패스키로 인증').click();
  await page.getByText('signed in').waitFor();
  assert.equal(sessions, 1);
  await page.goto(sso + '/interaction/test');
  await page.locator('[name=email]').fill(user.email);
  await page.locator('[name=password]').fill(password);
  await page.getByText('로그인', { exact: true }).click();
  await page.getByText('패스키로 인증').waitFor();
  assert.equal(finished, 0);
  await page.getByText('패스키로 인증').click();
  await page.getByText('approved').waitFor();
  assert.equal(finished, 1);
  assert.equal(sessions, 1);
  await login();
  await page.locator('summary').click();
  await page.getByLabel('복구 코드').fill(code);
  await page.getByText('패스키 해제 후 로그인').click();
  await page.getByText('signed in').waitFor();
  assert(!key);
  console.log('PASS: Chrome virtual UV enrollment, password login, OIDC interaction and recovery');
} finally {
  await browser.close();
}
