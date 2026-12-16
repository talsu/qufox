import { Inject, Injectable, BadRequestException } from '@nestjs/common';
import { PasswordService } from './services/password.service';
import { RateLimitService } from './services/rate-limit.service';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { createHash, randomBytes } from 'node:crypto';
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
} from '@simplewebauthn/server';
import type Redis from 'ioredis';
import { REDIS } from '../redis/redis.module';
import { PrismaService } from '../prisma/prisma.module';
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
function config(interaction?: string) {
  const rpID = process.env.PASSKEY_RP_ID;
  const origin = interaction ? process.env.SSO_ISSUER : process.env.PASSKEY_WEB_ORIGIN;
  if (!rpID || !origin) throw new BadRequestException();
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    url.protocol !== 'https:' ||
    !(url.hostname === rpID || url.hostname.endsWith('.' + rpID))
  )
    throw new BadRequestException();
  return { rpID, origin };
}
@Injectable()
export class PasskeyService {
  constructor(
    private readonly db: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly passwords: PasswordService,
    private readonly rate: RateLimitService,
  ) {}
  private async save(challenge: string, state: object) {
    await this.redis.set('passkey:' + challenge, JSON.stringify(state), 'EX', 180);
  }
  async beginLogin(user: { id: string; passwordHash: string }, interaction?: string) {
    const key = await this.db.passkey.findUnique({ where: { userId: user.id } });
    if (!key) return null;
    const { rpID, origin } = config(interaction);
    const passkey = await generateAuthenticationOptions({
      rpID,
      allowCredentials: [{ id: key.credentialId }],
      userVerification: 'required',
    });
    await this.save(passkey.challenge, {
      purpose: 'login',
      interaction,
      origin,
      userId: user.id,
      version: hash(user.passwordHash),
      credentialId: key.credentialId,
    });
    return { passkey };
  }

  private async take(challenge: string, purpose: string, interaction?: string) {
    if (typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challenge))
      throw new BadRequestException();
    const raw = await this.redis.getdel('passkey:' + challenge);
    if (!raw) throw new BadRequestException();
    const state = JSON.parse(raw);
    if (
      state.purpose !== purpose ||
      state.interaction !== interaction ||
      state.origin !== config(interaction).origin
    )
      throw new BadRequestException();
    const user = await this.db.user.findUnique({ where: { id: state.userId } });
    if (
      !user ||
      user.isDeactivated ||
      (user.lockedUntil && user.lockedUntil > new Date()) ||
      hash(user.passwordHash) !== state.version
    )
      throw new BadRequestException();
    return { state, user };
  }
  private async verify(
    challenge: string,
    response: unknown,
    key: { userId: string; credentialId: string; publicKey: string; counter: bigint },
    interaction?: string,
  ) {
    const { rpID, origin } = config(interaction);
    try {
      const proof = response as AuthenticationResponseJSON;
      const handle = proof.response.userHandle;
      if (
        proof.id !== key.credentialId ||
        (handle != null && handle !== Buffer.from(key.userId).toString('base64url'))
      )
        throw new BadRequestException();
      const result = await verifyAuthenticationResponse({
        response: proof,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
        credential: {
          id: key.credentialId,
          publicKey: Uint8Array.from(Buffer.from(key.publicKey, 'base64url')),
          counter: Number(key.counter),
        },
      });
      if (result.verified) return BigInt(result.authenticationInfo.newCounter);
    } catch {
      throw new BadRequestException();
    }
    throw new BadRequestException();
  }
  async finishLogin(
    body: { challenge: string; credential?: unknown; recoveryCode?: string },
    interaction?: string,
    approveRecovery?: (userId: string) => Promise<boolean>,
  ) {
    const { state, user } = await this.take(body.challenge, 'login', interaction);
    const key = await this.db.passkey.findUnique({ where: { userId: user.id } });
    if (!key || key.credentialId !== state.credentialId) throw new BadRequestException();
    if (typeof body.recoveryCode === 'string' && body.recoveryCode) {
      if (interaction && !(await approveRecovery?.(user.id))) throw new BadRequestException();
      const removed = await this.db.passkey.deleteMany({
        where: {
          userId: user.id,
          credentialId: key.credentialId,
          recoveryHash: hash(body.recoveryCode),
        },
      });
      if (!removed.count) throw new BadRequestException();
      return user;
    }
    const counter = await this.verify(body.challenge, body.credential, key, interaction);
    const updated = await this.db.passkey.updateMany({
      where: { userId: user.id, credentialId: key.credentialId, counter: key.counter },
      data: { counter },
    });
    if (!updated.count) throw new BadRequestException();
    return user;
  }

  async enroll(userId: string, password: string) {
    const { rpID, origin } = config();
    if (process.env.SSO_ISSUER) config('sso');
    await this.rate.enforce([{ key: `passkey:${userId}`, windowSec: 300, max: 5 }]);
    const user = await this.db.user.findUnique({ where: { id: userId } });
    if (
      !user?.emailVerified ||
      user.isDeactivated ||
      (user.lockedUntil && user.lockedUntil > new Date()) ||
      typeof password !== 'string' ||
      !password ||
      password.length > 128 ||
      !(await this.passwords.verify(user.passwordHash, password)) ||
      (await this.db.passkey.findUnique({ where: { userId } }))
    )
      throw new BadRequestException();
    const options = await generateRegistrationOptions({
      rpID,
      rpName: 'Qufox',
      userName: user.email,
      userID: Uint8Array.from(Buffer.from(userId)),
      authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
    });
    await this.save(options.challenge, {
      userId,
      version: hash(user.passwordHash),
      purpose: 'register',
      origin,
      email: user.email,
    });
    return options;
  }
  private async enrollment(userId: string, challenge: string, purpose: string) {
    const { state, user } = await this.take(challenge, purpose);
    if (user.id !== userId || !user.emailVerified || user.email !== state.email)
      throw new BadRequestException();
    return state;
  }
  async register(userId: string, body: { challenge: string; credential: unknown }) {
    const state = await this.enrollment(userId, body.challenge, 'register');
    const { rpID, origin } = config();
    const result = await verifyRegistrationResponse({
      response: body.credential as RegistrationResponseJSON,
      expectedChallenge: body.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    }).catch(() => {
      throw new BadRequestException();
    });
    if (!result.verified) throw new BadRequestException();
    const { id, publicKey, counter } = result.registrationInfo.credential;
    const recoveryCode = randomBytes(20).toString('hex');
    const passkey = await generateAuthenticationOptions({
      rpID,
      allowCredentials: [{ id }],
      userVerification: 'required',
    });
    await this.save(passkey.challenge, {
      ...state,
      purpose: 'activate',
      credentialId: id,
      publicKey: Buffer.from(publicKey).toString('base64url'),
      counter,
      recoveryHash: hash(recoveryCode),
    });
    return { passkey, recoveryCode };
  }
  async activate(
    userId: string,
    body: { challenge: string; credential: unknown; recoveryCode: string },
  ) {
    const state = await this.enrollment(userId, body.challenge, 'activate');
    if (typeof body.recoveryCode !== 'string' || hash(body.recoveryCode) !== state.recoveryHash)
      throw new BadRequestException();
    const { credentialId, publicKey, recoveryHash } = state;
    const counter = await this.verify(body.challenge, body.credential, {
      userId,
      credentialId,
      publicKey,
      counter: BigInt(state.counter),
    });
    await this.db.passkey.create({
      data: { userId, credentialId, publicKey, counter, recoveryHash },
    });
    return { enabled: true };
  }

  async status(userId: string) {
    const key = await this.db.passkey.findUnique({ where: { userId }, select: { userId: true } });
    return {
      enabled: !!key,
      available: !!(process.env.PASSKEY_RP_ID && process.env.PASSKEY_WEB_ORIGIN),
    };
  }
}
