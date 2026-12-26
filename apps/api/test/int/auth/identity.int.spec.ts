/**
 * Sign-in through Qufox Identity against a small local OIDC provider. Covers the browser flow,
 * first visit, revocation from Identity, re-authentication, and that the old routes are closed.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthIntEnv, pickCookie, setupAuthIntEnv } from './helpers';

const WEB = 'http://localhost:45173';
type Claims = Record<string, unknown>;
let env: AuthIntEnv;
let provider: Server;
let issuer = '';
const codes = new Map<string, { claims: Claims; challenge: string }>();
const versions = new Map<string, string | null>();
let statusDown = false;

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k', alg: 'RS256', use: 'sig' };
  provider = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', async () => {
      const json = (status: number, value: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(value));
      };
      if (req.url === '/jwks') return json(200, { keys: [jwk] });
      if (req.url === '/status') {
        if (statusDown) return json(503, {});
        return json(200, { version: versions.get(JSON.parse(body).sub) ?? null });
      }
      const form = new URLSearchParams(body);
      const code = codes.get(form.get('code') ?? '');
      codes.delete(form.get('code') ?? '');
      const verifier = createHash('sha256')
        .update(form.get('code_verifier') ?? '')
        .digest('base64url');
      if (!code || verifier !== code.challenge) return json(400, { error: 'invalid_grant' });
      const id_token = await new SignJWT(code.claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'k' })
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);
      return json(200, { id_token });
    });
  });
  await new Promise<void>((done) => provider.listen(0, '127.0.0.1', done));
  issuer = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  process.env.WEB_URL = WEB;
  process.env.IDENTITY_ISSUER = issuer;
  process.env.IDENTITY_STATUS_URL = issuer + '/status';
  env = await setupAuthIntEnv();
}, 240_000);

afterAll(async () => {
  delete process.env.IDENTITY_ISSUER;
  delete process.env.IDENTITY_STATUS_URL;
  await env?.stop();
  provider?.close();
}, 60_000);

const now = () => Math.floor(Date.now() / 1000);
let n = 0;
async function makeUser(data: object = {}) {
  const tag = `person${++n}`;
  const user = await env.prisma.user.create({
    data: {
      id: randomUUID(),
      email: `${tag}@example.test`,
      username: tag,
      passwordHash: 'x',
      ...data,
    },
  });
  versions.set(user.id, 'v1');
  return user;
}
/** Walks the redirect flow. `claims` overrides what the provider signs. */
async function signIn(
  who: { id: string; email: string },
  opts: { query?: string; claims?: Claims; cookie?: string; dropFlow?: boolean } = {},
) {
  const start = await request(env.baseUrl).get('/auth/identity/start?' + (opts.query ?? ''));
  expect(start.status).toBe(303);
  const url = new URL(start.headers.location);
  const q = url.searchParams;
  const code = randomUUID();
  codes.set(code, {
    challenge: q.get('code_challenge')!,
    claims: {
      iss: issuer,
      aud: 'qufox',
      sub: who.id,
      email: who.email,
      email_verified: true,
      nonce: q.get('nonce'),
      auth_time: now(),
      ...opts.claims,
    },
  });
  const cookies = [
    ...(opts.dropFlow ? [] : ['identity_flow=' + pickCookie(start.headers, 'identity_flow')]),
    ...(opts.cookie ? [opts.cookie] : []),
  ];
  const done = await request(env.baseUrl)
    .get(`/auth/identity/callback?code=${code}&state=${q.get('state')}`)
    .set('cookie', cookies.join('; '));
  expect(done.status).toBe(303);
  return { start: url, location: done.headers.location, res: done };
}
const refresh = (raw: string) =>
  request(env.baseUrl)
    .post('/auth/refresh')
    .set('origin', WEB)
    .set('cookie', `refresh_token=${raw}`);

describe('Identity sign-in', () => {
  it('signs an existing user in, returns to the requested page and refreshes', async () => {
    const user = await makeUser();
    const r = await signIn(user, { query: 'from=/invite/abc%3Fx=1' });
    expect(r.start.origin).toBe(issuer);
    expect(r.start.searchParams.get('redirect_uri')).toBe(WEB + '/api/auth/identity/callback');
    expect(r.location).toBe(WEB + '/invite/abc?x=1');
    const next = await refresh(pickCookie(r.res.headers, 'refresh_token')!);
    expect(next.status).toBe(200);
    const me = await request(env.baseUrl)
      .get('/auth/me')
      .set('authorization', `Bearer ${next.body.accessToken}`);
    expect(me.body).toMatchObject({ id: user.id, emailVerified: true });
  });

  it('never redirects to another site', async () => {
    const user = await makeUser();
    // `/`는 공개 홈페이지라서 로그인 뒤에 돌아갈 곳이 아니다. 메신저의 첫 화면으로 보낸다.
    for (const from of ['//evil.test/', 'https://evil.test', '/\\evil.test', 'javascript:1', '/'])
      expect((await signIn(user, { query: 'from=' + encodeURIComponent(from) })).location).toBe(
        WEB + '/app',
      );
  });

  it('refuses a foreign browser, a wrong nonce, audience, issuer and an unverified email', async () => {
    const user = await makeUser();
    const cases = [
      { dropFlow: true },
      { claims: { nonce: 'other' } },
      { claims: { aud: 'stream' } },
      { claims: { iss: 'https://evil.test' } },
      { claims: { email_verified: false } },
    ];
    for (const c of cases) {
      const r = await signIn(user, c);
      expect(r.location).toContain('/login?error=failed');
      expect(pickCookie(r.res.headers, 'refresh_token')).toBeNull();
    }
  });

  it('lets a new person choose a username once, with the Identity ID as user ID', async () => {
    const taken = await makeUser();
    const person = { id: randomUUID(), email: 'New.Person@example.test' };
    versions.set(person.id, 'v1');
    const r = await signIn(person, { query: 'from=/invite/abc' });
    expect(r.location).toBe(WEB + '/signup?from=%2Finvite%2Fabc');
    expect(pickCookie(r.res.headers, 'refresh_token')).toBeNull();
    const cookie = 'identity_pending=' + pickCookie(r.res.headers, 'identity_pending');
    const pending = await request(env.baseUrl).get('/auth/identity/pending').set('cookie', cookie);
    expect(pending.body).toEqual({ email: 'new.person@example.test' });
    const complete = (username: string, origin = WEB) =>
      request(env.baseUrl)
        .post('/auth/identity/complete')
        .set('origin', origin)
        .set('cookie', cookie)
        .send({ username });
    expect((await complete('newcomer', 'https://evil.test')).status).toBe(401);
    expect((await complete('no spaces')).status).toBe(400);
    expect((await complete(taken.username)).body.errorCode).toBe('AUTH_USERNAME_TAKEN');
    const ok = await complete('newcomer');
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ from: '/invite/abc' });
    expect((await refresh(pickCookie(ok.headers, 'refresh_token')!)).status).toBe(200);
    expect(await env.prisma.user.findUnique({ where: { id: person.id } })).toMatchObject({
      username: 'newcomer',
      emailVerified: true,
    });
    expect((await complete('second')).status).toBe(401);
  });

  it('does not join accounts by email', async () => {
    const user = await makeUser();
    const r = await signIn({ id: randomUUID(), email: user.email.toUpperCase() });
    expect(r.location).toContain('/login?error=email_conflict');
  });

  it('ends the session when Identity changes, and survives a short outage', async () => {
    const user = await makeUser();
    const r = await signIn(user);
    statusDown = true;
    const during = await refresh(pickCookie(r.res.headers, 'refresh_token')!);
    statusDown = false;
    expect(during.status).toBe(200);
    versions.set(user.id, 'v2'); // password reset
    const raw = pickCookie(during.headers, 'refresh_token')!;
    expect((await refresh(raw)).status).toBe(401);
    versions.set(user.id, 'v1');
    expect((await refresh(raw)).status).toBe(401);
    const again = await signIn(user);
    versions.set(user.id, null); // disabled
    expect((await refresh(pickCookie(again.res.headers, 'refresh_token')!)).status).toBe(401);
    expect((await signIn(user)).location).toContain('error=failed');
  });

  it('asks for a fresh sign-in before deactivation, then offers recovery', async () => {
    const user = await makeUser();
    const attempt = async (claims: Claims) => {
      const r = await signIn(user, { claims });
      const next = await refresh(pickCookie(r.res.headers, 'refresh_token')!);
      return request(env.baseUrl)
        .post('/users/me/deactivate')
        .set('authorization', `Bearer ${next.body.accessToken}`)
        .set('cookie', `refresh_token=${pickCookie(next.headers, 'refresh_token')}`)
        .send({});
    };
    const stale = await attempt({ auth_time: now() - 3600 });
    expect(stale.status).toBe(403);
    expect(stale.body.errorCode).toBe('REAUTH_REQUIRED');
    expect((await signIn(user, { query: 'fresh=1' })).start.searchParams.get('prompt')).toBe(
      'login',
    );
    expect((await attempt({})).status).toBe(204);
    expect((await signIn(user)).location).toContain('error=deactivated');
    expect((await signIn(user, { query: 'restore=1' })).location).toBe(WEB + '/app');
    expect((await env.prisma.user.findUnique({ where: { id: user.id } }))?.isDeactivated).toBe(
      false,
    );
  });

  it('closes every password route', async () => {
    const user = await makeUser();
    const r = await signIn(user);
    const { body } = await refresh(pickCookie(r.res.headers, 'refresh_token')!);
    const credentials = { email: user.email, username: 'abc', password: 'Quanta-Beetle-42!' };
    for (const [method, path] of [
      ['post', '/auth/signup'],
      ['post', '/auth/login'],
      ['post', '/auth/passkey/login'],
      ['get', '/auth/passkey'],
      ['post', '/auth/passkey/enroll'],
      ['post', '/auth/passkey/register'],
      ['post', '/auth/passkey/activate'],
      ['get', '/auth/verify-email?token=x'],
      ['post', '/auth/resend-verification'],
      ['post', '/auth/forgot-password'],
      ['post', '/auth/reset-password'],
      ['post', '/users/me/change-password'],
      ['post', '/users/me/change-email'],
      ['post', '/users/me/reactivate'],
      ['get', '/me/2fa'],
      ['post', '/me/2fa/totp/setup'],
      ['post', '/me/2fa/totp/verify'],
      ['delete', '/me/2fa/totp'],
      ['get', '/admin/sso/clients'],
    ] as const) {
      const res = await request(env.baseUrl)
        [method](path)
        .set('authorization', `Bearer ${body.accessToken}`)
        .set('origin', WEB)
        .send(method === 'get' ? undefined : credentials);
      expect(res.status, path).toBe(404);
    }
  });
});
