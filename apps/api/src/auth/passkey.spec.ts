import { expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
const user = {
  createdAt: new Date(),
  username: 'fixture',
  id: 'test-user',
  email: 'test@example.invalid',
  passwordHash: 'fixture',
  emailVerified: true,
};
it('withholds tokens and login success until second factor', async () => {
  const users = { findByEmail: async () => user, updateLoginSuccess: vi.fn() };
  const tokens = {
    signAccess: vi.fn(),
    issueRefreshForNewSession: vi.fn(async () => ({ raw: 'fixture' })),
  };
  const pending = { passkey: { challenge: 'pending' } };
  const auth = new AuthService(
    users as never,
    { verify: async () => true } as never,
    tokens as never,
    { enforce: vi.fn() } as never,
    {} as never,
    {
      authLoginsTotal: { labels: () => ({ inc: vi.fn() }) },
      beginLogin: async () => pending,
    } as never,
  );
  expect(await auth.login({ email: user.email, password: 'fixture' }, {})).toEqual(pending);
  expect(tokens.signAccess).not.toHaveBeenCalled();
  expect(tokens.issueRefreshForNewSession).not.toHaveBeenCalled();
  expect(users.updateLoginSuccess).not.toHaveBeenCalled();
});
import { PasskeyService } from './passkey.service';
import { createHash, generateKeyPairSync, sign, randomBytes } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import { afterEach } from 'vitest';
afterEach(() => {
  vi.unstubAllEnvs();
});
const origin = 'https://app.example.test';
const sha = (x: string | Buffer) => createHash('sha256').update(x).digest();
const id = randomBytes(32).toString('base64url');
const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const jwk = pair.publicKey.export({ format: 'jwk' });
const cose = Buffer.from(
  isoCBOR.encode(
    new Map<number, number | Uint8Array>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(jwk.x!, 'base64url')],
      [-3, Buffer.from(jwk.y!, 'base64url')],
    ]),
  ),
);
const record = {
  userId: user.id,
  credentialId: id,
  publicKey: cose.toString('base64url'),
  counter: 0n,
  recoveryHash: '',
};
function fixture(key: typeof record | null = record) {
  vi.stubEnv('PASSKEY_RP_ID', 'example.test');
  vi.stubEnv('PASSKEY_WEB_ORIGIN', origin);
  vi.stubEnv('SSO_ISSUER', 'https://sso.example.test');
  const store = new Map<string, string>();
  const redis = {
    set: vi.fn(async (k: string, v: string) => store.set(k, v)),
    getdel: async (k: string) => {
      const v = store.get(k);
      store.delete(k);
      return v;
    },
  };
  const db = {
    user: { findUnique: vi.fn(async () => user) },
    passkey: {
      findUnique: async () => key,
      updateMany: vi.fn(async () => ({ count: 1 })),
      create: vi.fn(),
      deleteMany: vi.fn(async ({ where }) => ({
        count: where.recoveryHash === key?.recoveryHash ? 1 : 0,
      })),
    },
  };
  const svc = new PasskeyService(
    db as never,
    redis as never,
    { verify: async (_: string, p: string) => p === 'fresh' } as never,
    { enforce: vi.fn() } as never,
  );
  return { svc, db, redis };
}
function assertion(challenge: string, flags = 5, site = origin) {
  const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin: site }));
  const data = Buffer.concat([sha('example.test'), Buffer.from([flags, 0, 0, 0, 1])]);
  const signature = sign('sha256', Buffer.concat([data, sha(client)]), pair.privateKey);
  return {
    id,
    rawId: id,
    type: 'public-key',
    clientExtensionResults: {},
    response: {
      clientDataJSON: client.toString('base64url'),
      authenticatorData: data.toString('base64url'),
      signature: signature.toString('base64url'),
    },
  };
}
it('accepts only a fresh signed UV assertion bound to this login', async () => {
  const { svc, db, redis } = fixture();
  const begin = async () => (await svc.beginLogin(user))!.passkey.challenge;
  const challenge = await begin();
  expect(redis.set).toHaveBeenCalledWith(expect.any(String), expect.any(String), 'EX', 180);
  const finish = (ch: string, flags = 5, site = origin, uid?: string) =>
    svc.finishLogin({ challenge: ch, credential: assertion(ch, flags, site) }, uid);
  await expect(finish(challenge)).resolves.toMatchObject({ id: user.id });
  await expect(finish(challenge)).rejects.toThrow();
  await expect(finish(await begin(), 1)).rejects.toThrow();
  await expect(finish(await begin(), 5, 'https://other.example.test')).rejects.toThrow();
  await expect(finish(await begin(), 5, origin, 'other')).rejects.toThrow();
  expect(db.passkey.updateMany).toHaveBeenCalledTimes(1);
});

function registration(challenge: string) {
  const data = Buffer.concat([
    sha('example.test'),
    Buffer.from([69, 0, 0, 0, 0]),
    Buffer.alloc(16),
    Buffer.from([0, 32]),
    Buffer.from(id, 'base64url'),
    cose,
  ]);
  const attestationObject = Buffer.from(
    isoCBOR.encode(
      new Map<string, string | Uint8Array | Map<string, string>>([
        ['fmt', 'none'],
        ['authData', data],
        ['attStmt', new Map()],
      ]),
    ),
  ).toString('base64url');
  return {
    id,
    rawId: id,
    type: 'public-key',
    clientExtensionResults: {},
    response: {
      clientDataJSON: Buffer.from(
        JSON.stringify({ type: 'webauthn.create', challenge, origin }),
      ).toString('base64url'),
      attestationObject,
    },
  };
}
it('only activates after verified email, fresh password, creation and a separate signed proof with recovery confirmation', async () => {
  const { svc, db } = fixture(null);
  db.user.findUnique.mockResolvedValueOnce({ ...user, emailVerified: false });
  await expect(svc.enroll(user.id, 'fresh')).rejects.toThrow();
  await expect(svc.enroll(user.id, 'wrong')).rejects.toThrow();
  const options = await svc.enroll(user.id, 'fresh');
  expect(options.authenticatorSelection?.userVerification).toBe('required');
  const { challenge } = options;
  const pending = await svc.register(user.id, { challenge, credential: registration(challenge) });
  expect(db.passkey.create).not.toHaveBeenCalled();
  expect(await svc.beginLogin(user)).toBeNull();
  const proof = pending.passkey.challenge;
  const body = {
    challenge: proof,
    credential: assertion(proof),
    recoveryCode: pending.recoveryCode,
  };
  await svc.activate(user.id, body);
  await expect(svc.activate(user.id, body)).rejects.toThrow();
  expect(db.passkey.create).toHaveBeenCalledWith({
    data: { ...record, counter: 1n, recoveryHash: sha(body.recoveryCode).toString('hex') },
  });
});
it('atomically removes the enrolled key only for the password-bound one-time recovery code', async () => {
  const code = randomBytes(20).toString('hex');
  const { svc, db } = fixture({ ...record, recoveryHash: sha(code).toString('hex') });
  const recover = async (recoveryCode: string) =>
    svc.finishLogin({ challenge: (await svc.beginLogin(user))!.passkey.challenge, recoveryCode });
  await expect(recover('invalid')).rejects.toThrow();
  await expect(recover(code)).resolves.toMatchObject({ id: user.id });
  expect(db.passkey.deleteMany).toHaveBeenLastCalledWith({
    where: { credentialId: id, userId: user.id, recoveryHash: sha(code).toString('hex') },
  });
});
it('preserves MFA on denied or missing OIDC recovery authorization', async () => {
  const recoveryCode = randomBytes(20).toString('hex');
  const { svc, db } = fixture({ ...record, recoveryHash: sha(recoveryCode).toString('hex') });
  for (const check of [async () => false, undefined]) {
    const challenge = (await svc.beginLogin(user, 'uid'))!.passkey.challenge;
    await expect(svc.finishLogin({ challenge, recoveryCode }, 'uid', check)).rejects.toThrow();
    expect(db.passkey.deleteMany).not.toHaveBeenCalled();
  }
});
import { AuthController } from './auth.controller';
it('normal login sets a refresh cookie only on successful passkey completion', async () => {
  const { svc } = fixture();
  const users = {
    findByEmail: async () => ({ ...user, createdAt: new Date() }),
    updateLoginSuccess: vi.fn(),
  };
  const tokens = {
    signAccess: vi.fn(() => 'access'),
    issueRefreshForNewSession: vi.fn(async () => ({ raw: 'fixture' })),
  };
  const auth = new AuthService(
    users as never,
    { verify: async () => true } as never,
    tokens as never,
    { enforce: vi.fn() } as never,
    {} as never,
    svc,
  );
  const controller = new AuthController(
    auth,
    svc,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const req = { headers: { origin } } as never;
  const res = { cookie: vi.fn(), setHeader: vi.fn() };
  const pending = await controller.login(
    { email: user.email, password: 'fixture' },
    req,
    res as never,
  );
  expect(res.cookie).not.toHaveBeenCalled();
  if (!('passkey' in pending)) throw Error();
  const challenge = pending.passkey.challenge;
  const result = await controller.passkeyLogin(
    { challenge, credential: assertion(challenge) },
    req,
    res as never,
  );
  expect(result.accessToken).toBe('access');
  expect(res.cookie).toHaveBeenCalledTimes(1);
  expect(await controller.passkeyStatus(user as never)).toMatchObject({ enabled: true });
});
it('rejects a mismatched discoverable credential user handle even with a valid signature', async () => {
  const { svc } = fixture();
  const challenge = (await svc.beginLogin(user))!.passkey.challenge;
  const proof = assertion(challenge);
  const credential = {
    ...proof,
    response: { ...proof.response, userHandle: Buffer.from('another-user').toString('base64url') },
  };
  await expect(svc.finishLogin({ challenge, credential })).rejects.toThrow();
});
