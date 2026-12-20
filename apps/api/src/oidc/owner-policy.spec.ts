import { ownerAuthorizationUrl } from './owner-policy';
import { createHash, generateKeyPairSync } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OidcProviderService } from './oidc-provider.service';

const owner = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const web = 'hermes-lab-web';
const desktop = 'hermes-lab-desktop';
const callback = 'https://rp.example.test/callback';
const production = [
  ['hermes-owner-web', 'https://hermes.qufox.com/auth/callback'],
  ['hermes-owner-desktop', 'https://hermes-desktop.qufox.com/auth/callback'],
];
function fixture(clientId = web) {
  const user = {
    id: owner,
    email: 'admin@example.test',
    emailVerified: true,
    isDeactivated: false,
    updatedAt: new Date(0),
  };
  const client = {
    clientId,
    enabled: true,
    clientSecretEnc: null as string | null,
    redirectUris: [callback],
    metadata: { openAccess: true, grantTypes: ['implicit'], responseTypes: ['id_token'] },
  };
  const prisma = {
    user: { findUnique: vi.fn(async (): Promise<typeof user | null> => user) },
    oAuthClient: {
      findUnique: vi.fn(async (): Promise<typeof client | null> => client),
      findMany: async () => [client],
    },
    oAuthClientAccess: { findUnique: vi.fn(async () => ({ id: 'allow' })) },
  };
  const service = new OidcProviderService(
    {} as never,
    prisma as never,
    {} as never,
    { verifyCredentials: async () => user } as never,
  );
  return { service, prisma, client, user };
}
beforeEach(() => {
  vi.stubEnv('SSO_HERMES_OWNER_SUB', owner);
  vi.stubEnv('SSO_ADMIN_EMAILS', 'admin@example.test');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});
describe('Hermes owner', () => {
  it.each(production)('%s 비소유자 관리자는 거부하고 소유자만 갱신합니다', async (id, uri) => {
    const { service, client, user } = fixture(id);
    client.redirectUris = [uri];
    user.id = other;
    expect(await service.isApproved(id, other)).toBe(false);
    const { exchange, refresh } = await session(id, uri);
    const result = await exchange().expect(200);
    const renewed = await refresh(result.body.refresh_token).expect(200);
    expect(renewed.body.refresh_token).toBeTruthy();
    vi.stubEnv('SSO_HERMES_OWNER_SUB', other);
    await refresh(renewed.body.refresh_token).expect(400);
  });
  it.each(production)('%s 전용 callback 한 개만 허용합니다', async (id, uri) => {
    const { service, client } = fixture(id);
    for (const uris of [
      ...production.filter(([key]) => key !== id).map(([, otherUri]) => [otherUri]),
      [uri + '/'],
      [uri + '?x=1'],
      [uri, callback],
      ['http://127.0.0.1:32891/callback'],
    ]) {
      client.redirectUris = uris;
      expect(await service['loadClients']()).toEqual([]);
      expect(await service.isApproved(id, owner)).toBe(false);
    }
  });
  it.each([web, desktop])('%s 관리자, 공개 접근, 승인 행보다 sub가 우선합니다', async (id) => {
    const { service, prisma } = fixture(id);
    expect(await service.isApproved(id, other)).toBe(false);
    expect(await service.isApproved(id, owner)).toBe(true);
    expect(prisma.oAuthClientAccess.findUnique).not.toHaveBeenCalled();
  });
  it.each([undefined, '', 'admin@example.test', owner + ',other', ' ' + owner])(
    '잘못된 소유자 설정 %s',
    async (value) => {
      vi.stubEnv('SSO_HERMES_OWNER_SUB', value);
      expect(await fixture().service.isApproved(web, owner)).toBe(false);
    },
  );
  it('활성 사용자와 활성 등록이 모두 필요합니다', async () => {
    const { service, user, client, prisma } = fixture();
    user.isDeactivated = true;
    expect(await service.isApproved(web, owner)).toBe(false);
    user.isDeactivated = false;
    client.enabled = false;
    expect(await service.isApproved(web, owner)).toBe(false);
    client.enabled = true;
    prisma.user.findUnique.mockResolvedValueOnce(null);
    expect(await service.isApproved(web, owner)).toBe(false);
    prisma.oAuthClient.findUnique.mockResolvedValueOnce(null);
    expect(await service.isApproved(web, owner)).toBe(false);
  });
});
describe('클라이언트 등록', () => {
  it.each([
    [web, callback],
    [desktop, 'http://127.0.0.1:32891/callback'],
  ])('%s 공개 code 전용', async (id, uri) => {
    const { service, client } = fixture(id);
    client.redirectUris = [uri];
    expect(await service['loadClients']()).toEqual([
      expect.objectContaining({
        client_id: id,
        redirect_uris: [uri],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      }),
    ]);
  });
  it.each(
    [
      [],
      [callback, callback],
      ['https://*.example.test/cb'],
      ['https://example.test/#x'],
      ['http://example.test/cb'],
      ['not a url'],
    ].map((uris) => ({ uris })),
  )('잘못된 등록은 제외합니다: $uris', async ({ uris }) => {
    const { service, client } = fixture();
    client.redirectUris = uris;
    expect(await service['loadClients']()).toEqual([]);
    expect(await service.isApproved(web, owner)).toBe(false);
  });
  it('시크릿이 설정된 공개 클라이언트는 제외합니다', async () => {
    const { service, client } = fixture();
    client.clientSecretEnc = 'invalid';
    expect(await service['loadClients']()).toEqual([]);
  });
});
// 실제 provider와 HTTP 경로를 사용하되 저장소는 provider의 메모리 어댑터로 대체합니다.
vi.mock('./redis-adapter', () => ({ makeRedisAdapter: () => undefined }));
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const verifier = 'a'.repeat(64);
const auth = {
  client_id: web,
  redirect_uri: callback,
  response_type: 'code',
  scope: 'openid offline_access',

  code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  code_challenge_method: 'S256',
};
const path = (uri: string) => new URL(uri, 'http://localhost').pathname;
async function pending(clientId = web, uri = callback) {
  vi.stubEnv('SSO_ISSUER', 'http://localhost');

  vi.stubEnv(
    'SSO_JWT_PRIVATE_KEY_B64',
    Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64'),
  );
  const { service, client, user } = fixture(clientId);
  client.redirectUris = [uri];
  await service.onModuleInit();
  const handler = service.getSsoHandler();
  if (!handler) throw Error('provider disabled');
  const agent = request.agent(handler);
  const start = await agent
    .get('/auth')
    .query({ ...auth, client_id: clientId, redirect_uri: uri })
    .expect(303);
  const login = await agent
    .post(path(start.headers.location) + '/login')
    .type('form')
    .send({})
    .expect(303);
  const resumed = await agent.get(path(login.headers.location)).expect(303);
  const route = path(resumed.headers.location);
  const page = await agent.get(route).expect(200);
  expect(page.headers['cache-control']).toContain('no-store');
  expect(page.text).toContain('30일');
  expect(page.text).toContain(clientId);
  expect(page.text).toContain(clientId.endsWith('-web') ? 'Hermes 웹' : 'Hermes Desktop');
  const post = (decision: string, origin = 'http://localhost', uid = route.split('/').pop()) =>
    agent
      .post(route + '/owner-consent')
      .set('Origin', origin)
      .type('form')
      .send({ decision, uid });
  return { agent, client, user, post, service, route };
}
async function session(clientId = web, uri = callback) {
  const { agent, client, user, post, service } = await pending(clientId, uri);
  const consent = await post('allow').expect(303);
  const done = await agent.get(path(consent.headers.location)).expect(303);
  const code = new URL(done.headers.location).searchParams.get('code');
  expect(code).toBeTruthy();
  const exchange = (redirect: string | null = uri, codeVerifier = verifier) =>
    agent
      .post('/token')
      .type('form')
      .send({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        code_verifier: codeVerifier,
        redirect_uri: redirect ?? undefined,
      });
  const refresh = (token: string) =>
    agent
      .post('/token')
      .type('form')
      .send({ grant_type: 'refresh_token', client_id: clientId, refresh_token: token });
  return { agent, client, user, exchange, refresh, service };
}
describe('실제 provider', () => {
  it('취소 후 코드가 발급되지 않습니다', async () => {
    const { agent, post } = await pending();
    const canceled = await post('deny').expect(303);
    const done = await agent.get(path(canceled.headers.location)).expect(303);
    const params = new URL(done.headers.location).searchParams;
    expect(params.get('error')).toBe('access_denied');
    expect(params.has('code')).toBe(false);
  });
  it('다른 출처, 누락된 선택, 잘못된 UID, 승인 전 권한 변경을 거부합니다', async () => {
    const { post } = await pending();
    await post('allow', 'https://other.invalid').expect(403);
    await post('').expect(403);
    await post('allow', 'http://localhost', 'wrong').expect(403);
    vi.stubEnv('SSO_HERMES_OWNER_SUB', other);
    await post('allow').expect(403);
  });
  it('갱신 기한은 연장되지 않으며 재사용 시 해당 계열을 폐기합니다', async () => {
    const { exchange, refresh, service } = await session();
    const first = (await exchange().expect(200)).body.refresh_token;
    const provider = service.getProvider();
    const token = await provider.RefreshToken.find(first);
    expect(token.exp - token.iat).toBeGreaterThan(29 * 86400);
    expect(token.exp - token.iat).toBeLessThanOrEqual(30 * 86400);
    const grant = await provider.Grant.find(token.grantId);
    expect(grant.exp - grant.iat).toBe(30 * 86400);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime((token.iat + 20 * 86400) * 1000);
    const next = (await refresh(first).expect(200)).body.refresh_token;
    expect(next).not.toBe(first);
    expect((await provider.RefreshToken.find(next)).exp).toBeLessThanOrEqual(token.exp);
    await refresh(first).expect(400);
    await refresh(next).expect(400);
  });
  it('30일이 지나면 새 토큰으로도 갱신하지 못합니다', async () => {
    const { exchange, refresh, service } = await session(desktop);
    const result = await exchange().expect(200);
    const claims = JSON.parse(
      Buffer.from(result.body.id_token.split('.')[1], 'base64url').toString(),
    );
    expect(claims.exp - claims.iat).toBe(900);
    const first = result.body.refresh_token;
    const token = await service.getProvider().RefreshToken.find(first);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime((token.iat + 29 * 86400) * 1000);
    const next = (await refresh(first).expect(200)).body.refresh_token;
    vi.setSystemTime((token.iat + 30 * 86400 + 120) * 1000);
    await refresh(next).expect(400);
  });
  it('기존 동의가 있어도 새 로그인은 명시적으로 확인합니다', async () => {
    const { agent } = await session();
    const start = await agent.get('/auth').query(auth).expect(303);
    expect(path(start.headers.location)).toMatch(/^\/interaction\//);
    const form = await agent.get(path(start.headers.location)).expect(200);
    expect(form.text).toContain('로그인 유지 허용');
  });
  it('소유자는 코드를 교환하고 갱신할 수 있습니다', async () => {
    const { exchange, refresh } = await session();
    const result = await exchange().expect(200);
    expect(result.body.id_token).toBeTruthy();
    await refresh(result.body.refresh_token).expect(200);
  });
  it('기존 세션과 동의로 소유자 검사를 건너뛰지 않습니다', async () => {
    const { agent } = await session();
    vi.stubEnv('SSO_HERMES_OWNER_SUB', other);
    const res = await agent
      .get('/auth')
      .query({ ...auth, prompt: 'none' })
      .expect(303);
    expect(new URL(res.headers.location).searchParams.has('error')).toBe(true);
  });
  it('소유자 변경 후 기존 코드를 거부합니다', async () => {
    const { exchange } = await session();
    vi.stubEnv('SSO_HERMES_OWNER_SUB', other);
    await exchange().expect(400);
  });
  it('등록 해제 후 갱신을 거부합니다', async () => {
    const { client, exchange, refresh } = await session();
    const result = await exchange().expect(200);
    client.enabled = false;
    await refresh(result.body.refresh_token).expect(400);
  });
  it('소유자가 바뀌면 갱신도 거부합니다', async () => {
    const { exchange, refresh } = await session();
    const result = await exchange().expect(200);
    vi.stubEnv('SSO_HERMES_OWNER_SUB', other);
    await refresh(result.body.refresh_token).expect(400);
  });
  it('코드 교환에는 정확한 callback이 필요합니다', async () => {
    const { exchange } = await session();
    await exchange(callback + '/').expect(400);
    await exchange(null).expect(400);
  });
  it('authorize에서 명시적인 callback, S256, code만 허용합니다', async () => {
    const { agent } = await session();
    for (const invalid of [
      { redirect_uri: undefined },
      { redirect_uri: callback + '/' },
      { code_challenge_method: 'plain' },
      { code_challenge: undefined, code_challenge_method: undefined },
      { response_type: 'id_token', nonce: 'test' },
    ]) {
      const res = await agent.get('/auth').query({ ...auth, prompt: 'none', ...invalid });
      if (res.status === 400) continue;
      expect(res.status).toBe(303);
      const uri = new URL(res.headers.location);
      expect(
        uri.searchParams.has('error') || uri.hash.includes('error='),
        JSON.stringify(invalid),
      ).toBe(true);
    }
  });
  it('데스크톱은 등록한 포트만 허용하고 verifier를 검증합니다', async () => {
    const uri = 'http://127.0.0.1:32891/callback';
    const { agent, exchange } = await session(desktop, uri);
    await agent
      .get('/auth')
      .query({ ...auth, client_id: desktop, redirect_uri: 'http://127.0.0.1:32892/callback' })
      .expect(400);
    await exchange(uri, 'b'.repeat(64)).expect(400);
    await exchange().expect(200);
  });
  it('부팅 후 callback이 변경되면 기존 코드도 거부합니다', async () => {
    const { client, exchange } = await session();
    client.redirectUris = [callback + '/new'];
    await exchange().expect(400);
  });
  it('계정이 비활성화되면 기존 토큰을 갱신하지 않습니다', async () => {
    const { user, exchange, refresh } = await session();
    const result = await exchange().expect(200);
    user.isDeactivated = true;
    await refresh(result.body.refresh_token).expect(400);
  });
});
describe('인가 요청의 적용 범위', () => {
  it.each([
    ['code', 'id_token'],
    ['id_token', 'code'],
  ])('response_type이 %s, %s 순으로 중복되면 요청을 변경하지 않습니다', (first, second) => {
    const url = `/auth?client_id=${web}&response_type=${first}&response_type=${second}&scope=openid+offline_access`;
    expect(ownerAuthorizationUrl(url)).toBe(url);
  });

  it('명시된 prompt, 다른 클라이언트, 일반 로그인, 중복 값은 변경하지 않습니다', () => {
    const url = `/auth?client_id=${web}&response_type=code&scope=openid+offline_access`;
    expect(ownerAuthorizationUrl(url)).toBe(url + '&prompt=consent');
    for (const raw of [
      url + '&prompt=none',
      url + '&prompt=login',
      url + '&prompt=consent',
      url + '&scope=openid',
      url + '&client_id=other',
      url.replace(web, 'other'),
      url.replace('+offline_access', ''),
      url.replace('/auth?', '/token?'),
    ])
      expect(ownerAuthorizationUrl(raw)).toBe(raw);
  });
});
