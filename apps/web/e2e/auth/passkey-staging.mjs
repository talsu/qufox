// Run via passkey-staging.sh after building shared-types, Prisma client and API.
import { chromium } from '@playwright/test';
import { build } from 'vite';
import { createRequire } from 'node:module';
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const api = createRequire(new URL('../../../api/package.json', import.meta.url));
const { PasskeyService } = api('./dist/auth/passkey.service');
const { AuthService } = api('./dist/auth/auth.service');
const { AuthController } = api('./dist/auth/auth.controller');
const { UsersService } = api('./dist/users/users.service');
const { PasswordService } = api('./dist/auth/services/password.service');
const { RateLimitService } = api('./dist/auth/services/rate-limit.service');
const { TokenService } = api('./dist/auth/services/token.service');
const { OidcProviderService } = api('./dist/oidc/oidc-provider.service');
const { jwtVerify, createLocalJWKSet } = await import(api.resolve('jose'));
const run = process.env.MFA_DIR;
assert.match(run ?? '', /\/\.mfa\.\w+$/);
const db = new (api('@prisma/client').PrismaClient)({
  datasourceUrl: `postgresql://fixture@localhost/postgres?host=${run}`,
});
const redis = new (api('ioredis'))({ path: run + '/redis.sock', retryStrategy: () => null });
const server = createServer({ key: readFileSync(run + '/key'), cert: readFileSync(run + '/cert') });
let browser;
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const origin = 'https://app.example.test',
    sso = `https://sso.example.test:${port}`,
    rp = `https://rp.example.test:${port}`,
    redirect_uri = rp + '/callback',
    client_id = 'fixture';
  Object.assign(process.env, {
    PASSKEY_WEB_ORIGIN: origin,
    PASSKEY_RP_ID: 'example.test',
    SSO_ISSUER: sso,
    SSO_ADMIN_EMAILS: '',
    APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    SSO_JWT_PRIVATE_KEY_B64: Buffer.from(
      generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
        type: 'pkcs8',
        format: 'pem',
      }),
    ).toString('base64'),
  });
  assert.equal(await redis.dbsize(), 0);
  assert.equal(await db.user.count(), 0);
  const password = randomUUID() + '!Aa',
    passwords = new PasswordService(),
    rate = new RateLimitService(redis);
  const user = await db.user.create({
    data: {
      id: randomUUID(),
      username: 'fixture',
      email: 'fixture@example.test',
      emailVerified: true,
      passwordHash: await passwords.hash(password),
    },
  });
  await db.oAuthClient.create({
    data: { clientId: client_id, name: 'Local RP', redirectUris: [redirect_uri] },
  });
  const tokens = new TokenService(
    new (api('@nestjs/jwt').JwtService)({ secret: randomBytes(32) }),
    db,
    {},
  );
  const passkeys = new PasskeyService(db, redis, passwords, rate);
  const auth = new AuthService(new UsersService(db), passwords, tokens, rate, {}, passkeys);
  const controller = new AuthController(auth, passkeys, {}, {}, rate);
  const provider = new OidcProviderService(redis, db, {}, auth);
  await provider.onModuleInit();
  assert(provider.isEnabled());
  const app = provider.getSsoHandler();
  let callbacks = 0;
  server.on('request', (req, res) => {
    if (req.headers.host === new URL(sso).host) return app(req, res);
    if (req.headers.host === new URL(rp).host && req.url.startsWith('/callback?')) {
      callbacks++;
      return res.end('Local RP');
    }
    res.writeHead(404).end();
  });
  const request = api('supertest')(app);
  const headers = { Host: new URL(sso).host, 'X-Forwarded-Proto': 'https' };
  const { body: discovery } = await request
    .get('/.well-known/openid-configuration')
    .set(headers)
    .expect(200);
  assert.equal(discovery.issuer, sso);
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
    build: {
      write: false,
      rollupOptions: {
        input: entry,
        onwarn(w, warn) {
          if (w.code !== 'MODULE_LEVEL_DIRECTIVE') warn(w);
        },
        output: { inlineDynamicImports: true },
      },
    },
  });
  browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--no-proxy-server',
      '--host-resolver-rules=MAP *.example.test 127.0.0.1, MAP * ~NOTFOUND',
    ],
  });
  const page = await browser.newPage({ ignoreHTTPSErrors: true });
  page.setDefaultTimeout(8000);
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
    if ([sso, rp].includes(url.origin)) return route.continue();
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
    const body = req.postDataJSON(),
      step = path.split('/').pop();
    let result;
    if (path === '/api/auth/login') result = await controller.login(body, context, res);
    else if (step === 'login') result = await controller.passkeyLogin(body, context, res);
    else if (step === 'passkey') result = await controller.passkeyStatus(user);
    else if (['enroll', 'register', 'activate'].includes(step))
      result = await controller[step](user, context, body);
    else return route.abort();
    if (result.accessToken)
      assert.equal((await tokens.verifyAccess(result.accessToken)).sub, user.id);
    return route.fulfill({ json: result });
  });
  const verify = page.getByText('패스키로 인증');
  async function cancel() {
    await page.evaluate(() => {
      navigator.credentials.get = () => {
        delete navigator.credentials.get;
        return Promise.reject(new DOMException('Cancelled', 'NotAllowedError'));
      };
    });
    await verify.click();
    await page.getByText(/취소/).first().waitFor();
  }
  async function enroll() {
    await page.goto(origin + '/settings');
    await page.getByLabel('패스키 등록용 현재 비밀번호').fill(password);
    await page.getByText('패스키 등록', { exact: true }).click();
    const recovery = await page.locator('code').innerText();
    assert.equal(await db.passkey.count(), 0);
    await page.getByLabel('저장한 복구 코드 확인').fill(recovery);
    await page.getByText('패스키 확인 및 활성화').click();
    await page.getByText('패스키 사용 중').waitFor();
    assert.equal(await db.passkey.count(), 1);
    return recovery;
  }
  async function login() {
    await page.goto(origin + '/login');
    await page.getByTestId('login-email').fill(user.email);
    await page.getByTestId('login-password').fill(password);
    await page.getByTestId('login-submit').click();
    await verify.waitFor();
  }
  const recovery = await enroll();
  console.log('PASS: WebAuthn enrollment + UV activation');
  await login();
  await cancel();
  assert.equal(await db.refreshToken.count(), 0);
  await verify.click();
  await page.getByText('signed in').waitFor();
  assert.equal(await db.refreshToken.count(), 1);
  console.log('PASS: normal cancellation, retry, login + PostgreSQL refresh session');
  for (const mode of ['denied', 'allowed', 'recovery']) {
    if (mode === 'allowed')
      await db.oAuthClientAccess.create({ data: { clientId: client_id, userId: user.id } });
    await page.context().clearCookies();
    const before = callbacks;
    const code_verifier = randomBytes(32).toString('base64url'),
      state = randomUUID(),
      nonce = randomUUID();
    const params = new URLSearchParams({
      client_id,
      redirect_uri,
      response_type: 'code',
      scope: 'openid email',
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(code_verifier).digest('base64url'),
    });
    await page.goto(discovery.authorization_endpoint + '?' + params);
    await page.locator('[name=email]').fill(user.email);
    await page.locator('[name=password]').fill(password);
    await page.getByText('로그인', { exact: true }).click();
    await verify.waitFor();
    await cancel();
    assert.equal(callbacks, before);
    assert(!(await page.context().cookies(sso)).some((c) => c.name === 'sso_session'));
    const challengeKey = 'passkey:' + (await page.locator('[name=challenge]').inputValue());
    assert((await redis.ttl(challengeKey)) > 0);
    if (mode === 'recovery') {
      await page.locator('summary').click();
      await page.getByLabel('복구 코드').fill(recovery);
      await page.getByText('패스키 해제 후 로그인').click();
    } else await verify.click();
    if (mode === 'denied') {
      await page.getByText(/승인되지 않았습니다/).waitFor();
      assert.equal(callbacks, 0);
      console.log('PASS: SSO cancellation + denied ACL without RP callback');
      continue;
    }
    await page.getByText('Local RP').waitFor();
    assert.equal(callbacks, before + 1);
    assert.equal(await redis.exists(challengeKey), 0);
    const query = new URL(page.url()).searchParams;
    assert.equal(query.get('state'), state);
    assert(query.has('code'));
    const { body } = await request
      .post(new URL(discovery.token_endpoint).pathname)
      .set(headers)
      .type('form')
      .send({
        client_id,
        redirect_uri,
        grant_type: 'authorization_code',
        code: query.get('code'),
        code_verifier,
      })
      .expect(200);
    const { body: jwks } = await request
      .get(new URL(discovery.jwks_uri).pathname)
      .set(headers)
      .expect(200);
    const { payload } = await jwtVerify(body.id_token, createLocalJWKSet(jwks), {
      issuer: sso,
      audience: client_id,
      algorithms: ['RS256'],
    });
    assert.equal(payload.sub, user.id);
    assert.equal(payload.nonce, nonce);
    assert.equal(payload.email, user.email);
    assert(body.access_token);
    assert.equal(await db.refreshToken.count(), 1);
    console.log(
      `PASS: SSO ${mode} + RP PKCE exchange + JWKS signature, issuer, audience, nonce, subject, email`,
    );
  }
  assert.equal(await db.passkey.count(), 0);
  const nextRecovery = await enroll();
  assert(nextRecovery !== recovery);
  await login();
  await page.locator('summary').click();
  await page.getByLabel('복구 코드').fill(nextRecovery);
  await page.getByText('패스키 해제 후 로그인').click();
  await page.getByText('signed in').waitFor();
  assert.equal(await db.passkey.count(), 0);
  assert.equal(await db.refreshToken.count(), 2);

  console.log('PASS: recovery removes key, new session + re-enrollment');
} finally {
  await browser?.close();
  server.close();
  server.closeAllConnections();
  redis.disconnect();
  await db.$disconnect();
}
