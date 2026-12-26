// Sign-in through Qufox Identity (account.qufox.com / sso.qufox.com).
//
// IDENTITY_ISSUER turns this on. While it is set, the messenger's own password, passkey and
// sign-up routes answer 404 (LocalAuthGuard) and accounts live in Identity only. The messenger
// keeps its own refresh sessions, and User.id equals the Identity `sub`.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type Redis from 'ioredis';
import {
  IdentityFlowSchema,
  IdentityPendingSchema,
  IdentityPersonSchema,
  IdentityStatusSchema,
  IdentityTokenSchema,
  type IdentityFlow,
  type IdentityPerson,
} from '@qufox/shared-types';
import { PrismaService } from '../../prisma/prisma.module';
import { REDIS } from '../../redis/redis.module';
import { DomainError } from '../../common/errors/domain-error';
import { ErrorCode } from '../../common/errors/error-code.enum';
import { esmImport } from '../../oidc/esm';
import { TokenService } from '../services/token.service';

export const CLIENT_ID = 'qufox';
const FLOW_SEC = 600;
const PENDING_SEC = 1800;
const RECENT_SEC = 600;
// Identity may be briefly unreachable. Existing sessions survive that, but not for long.
const UNCHECKED_MAX_MS = 24 * 60 * 60 * 1000;
const RECOVERY_MS = 30 * 24 * 60 * 60 * 1000;

const env = (name: string) => (process.env[name] ?? '').trim().replace(/\/$/, '');
export const identityEnabled = () => env('IDENTITY_ISSUER') !== '';
const webUrl = () => env('WEB_URL') || 'http://localhost:45173';
const callbackUrl = () => webUrl() + '/api/auth/identity/callback';
const random = () => randomBytes(32).toString('base64url');
const sha256 = (value: string) => createHash('sha256').update(value).digest('base64url');

/** The messenger's first screen. `/` is the public home page, so it is never a place to return to. */
const APP_HOME = '/app';

/** Only paths on this site. Anything else becomes the messenger's first screen. */
export function safePath(from: unknown): string {
  if (typeof from !== 'string' || !/^\/(?![/\\])/.test(from) || from.length > 1024) return APP_HOME;
  try {
    const url = new URL(from, webUrl());
    if (url.origin !== new URL(webUrl()).origin || url.pathname === '/') return APP_HOME;
    return url.pathname + url.search;
  } catch {
    return APP_HOME;
  }
}

/** Shown on /login?error=... The page owns the wording. */
export class SignInProblem extends Error {
  constructor(
    readonly reason: 'failed' | 'cancelled' | 'deactivated' | 'email_conflict',
    readonly from = APP_HOME,
  ) {
    super(reason);
  }
}

type Person = { sub: string; authTime: number };
export type Meta = { userAgent?: string; ip?: string };

@Injectable()
export class IdentityService {
  private readonly logger = new Logger(IdentityService.name);
  private keys: unknown;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async start(input: { from?: unknown; fresh: boolean; restore: boolean }) {
    const browser = random();
    const state = random();
    const verifier = random();
    const nonce = random();
    const flow: IdentityFlow = {
      browser: sha256(browser),
      verifier,
      nonce,
      from: safePath(input.from),
      restore: input.restore,
    };
    await this.redis.set(`identity:flow:${state}`, JSON.stringify(flow), 'EX', FLOW_SEC);
    const query = new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: callbackUrl(),
      response_type: 'code',
      scope: 'openid profile email',
      state,
      nonce,
      code_challenge: sha256(verifier),
      code_challenge_method: 'S256',
      // Asking for max_age makes the provider include auth_time.
      max_age: '604800',
      ...(input.fresh ? { prompt: 'login' } : {}),
    });
    return { browser, url: `${env('IDENTITY_ISSUER')}/auth?${query}` };
  }

  /** Verifies the provider's answer. Returns a session, or a pending sign-up for a new person. */
  async callback(query: Record<string, unknown>, browser: string | undefined, meta: Meta) {
    const state = typeof query.state === 'string' ? query.state : '';
    const raw = state ? await this.redis.getdel(`identity:flow:${state}`) : null;
    const flow = raw ? IdentityFlowSchema.parse(JSON.parse(raw)) : null;
    if (!flow || !browser || sha256(browser) !== flow.browser) throw new SignInProblem('failed');
    if (typeof query.code !== 'string')
      throw new SignInProblem(query.error === 'access_denied' ? 'cancelled' : 'failed', flow.from);

    let person: IdentityPerson;
    try {
      person = await this.exchange(query.code, flow.verifier);
    } catch (error) {
      this.logger.warn(
        `identity sign-in refused: ${error instanceof Error ? error.name : 'error'}`,
      );
      throw new SignInProblem('failed', flow.from);
    }
    if (person.nonce !== flow.nonce) throw new SignInProblem('failed', flow.from);

    const user = await this.prisma.user.findUnique({ where: { id: person.sub } });
    if (!user) {
      const email = person.email.toLowerCase();
      // Never join accounts by email: only the same `sub` is the same person.
      const taken = await this.prisma.user.findFirst({
        where: { email: { equals: email, mode: 'insensitive' } },
        select: { id: true },
      });
      if (taken) throw new SignInProblem('email_conflict', flow.from);
      const pending = random();
      await this.redis.set(
        `identity:pending:${sha256(pending)}`,
        JSON.stringify({ sub: person.sub, email, from: flow.from, authTime: person.auth_time }),
        'EX',
        PENDING_SEC,
      );
      return { pending, from: flow.from };
    }
    if (user.isDeactivated) {
      const recoverable =
        !user.anonymizedAt &&
        !!user.deactivatedAt &&
        user.deactivatedAt.getTime() > Date.now() - RECOVERY_MS;
      if (!recoverable) throw new SignInProblem('failed', flow.from);
      if (!flow.restore) throw new SignInProblem('deactivated', flow.from);
      await this.prisma.user.update({
        where: { id: user.id },
        data: { isDeactivated: false, deactivatedAt: null },
      });
      await this.redis.del(`deactivated:${user.id}`);
    }
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerified: true,
        lastLoginAt: new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });
    const session = await this.open({ sub: user.id, authTime: person.auth_time }, meta);
    if (!session) throw new SignInProblem('failed', flow.from);
    return { session, from: flow.from };
  }

  async pending(cookie: string | undefined) {
    const raw = cookie ? await this.redis.get(`identity:pending:${sha256(cookie)}`) : null;
    return raw ? IdentityPendingSchema.parse(JSON.parse(raw)) : null;
  }

  /** First visit of an Identity account: the person picks a messenger username. */
  async complete(cookie: string | undefined, username: string, meta: Meta) {
    const person = await this.pending(cookie);
    if (!person)
      throw new DomainError(ErrorCode.AUTH_INVALID_TOKEN, 'sign-in expired; please sign in again');
    if (await this.prisma.user.findUnique({ where: { username }, select: { id: true } }))
      throw new DomainError(ErrorCode.AUTH_USERNAME_TAKEN, 'username already taken');
    try {
      await this.prisma.user.create({
        data: {
          id: person.sub,
          email: person.email,
          username,
          // Not an argon2 hash, so no password can ever match it.
          passwordHash: 'identity',
          emailVerified: true,
          lastLoginAt: new Date(),
        },
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002')
        throw new DomainError(ErrorCode.AUTH_USERNAME_TAKEN, 'username already taken');
      throw error;
    }
    await this.redis.del(`identity:pending:${sha256(cookie!)}`);
    const session = await this.open(person, meta);
    if (!session) throw new DomainError(ErrorCode.AUTH_INVALID_TOKEN, 'account is not available');
    return { session, from: person.from };
  }

  /**
   * Called before every refresh rotation. A password reset, a disabled account or a withdrawn
   * consent in Identity ends the messenger session here, within one access-token lifetime.
   */
  async assertCurrent(refreshRaw: string): Promise<void> {
    if (!identityEnabled()) return;
    const record = await this.tokens.sessionForRaw(refreshRaw);
    if (!record) return; // Unknown, expired or reused tokens are rotate()'s decision.
    const key = `identity:session:${record.familyId}`;
    const saved = await this.redis.get(key);
    const known = saved ? (JSON.parse(saved) as { version: string; at: number }) : null;
    let version: string | null | undefined;
    if (known) {
      try {
        version = await this.status(record.userId);
      } catch {
        this.logger.warn('identity status unavailable');
        if (Date.now() - known.at < UNCHECKED_MAX_MS) return;
      }
    }
    if (!known || version !== known.version) {
      await this.tokens.revokeRaw(refreshRaw);
      await this.redis.del(key);
      throw new DomainError(ErrorCode.AUTH_INVALID_TOKEN, 'sign in again');
    }
    await this.remember(record.familyId, known.version);
  }

  /** For irreversible actions: the person must have just entered their credentials. Single use. */
  async requireRecent(refreshRaw: unknown, userId: string): Promise<void> {
    const record =
      typeof refreshRaw === 'string' ? await this.tokens.sessionForRaw(refreshRaw) : null;
    if (
      !record ||
      record.userId !== userId ||
      (await this.redis.del(`identity:recent:${record.familyId}`)) !== 1
    )
      throw new DomainError(ErrorCode.REAUTH_REQUIRED, 'please sign in again to confirm');
  }

  private async open(person: Person, meta: Meta) {
    const version = await this.status(person.sub).catch(() => null);
    if (!version) return null;
    const { raw, familyId } = await this.tokens.issueRefreshForNewSession(person.sub, meta);
    await this.remember(familyId, version);
    if (Date.now() / 1000 - person.authTime < RECENT_SEC / 2)
      await this.redis.set(`identity:recent:${familyId}`, '1', 'EX', RECENT_SEC);
    return raw;
  }

  private async remember(familyId: string, version: string) {
    const ttl = Number(process.env.REFRESH_TOKEN_TTL ?? 604800);
    const value = JSON.stringify({ version, at: Date.now() });
    await this.redis.set(`identity:session:${familyId}`, value, 'EX', ttl);
  }

  /** Opaque account version, or null when the account may no longer use the messenger. */
  private async status(sub: string): Promise<string | null> {
    const res = await fetch(env('IDENTITY_STATUS_URL'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sub, clientId: CLIENT_ID }),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error('identity status ' + res.status);
    return IdentityStatusSchema.parse(await res.json()).version;
  }

  private async exchange(code: string, verifier: string) {
    const issuer = env('IDENTITY_ISSUER');
    const res = await fetch(issuer + '/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: CLIENT_ID,
        redirect_uri: callbackUrl(),
        code,
        code_verifier: verifier,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error('token endpoint ' + res.status);
    const { id_token } = IdentityTokenSchema.parse(await res.json());
    const jose = await esmImport('jose');
    this.keys ??= jose.createRemoteJWKSet(new URL(issuer + '/jwks'));
    const { payload } = await jose.jwtVerify(id_token, this.keys, {
      issuer,
      audience: CLIENT_ID,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat'],
      clockTolerance: 5,
    });
    return IdentityPersonSchema.parse(payload);
  }
}
