import { Prisma } from '@prisma/client';
import { expect, it, vi } from 'vitest';
import { ErrorCode } from '../../../src/common/errors/error-code.enum';
import { FRIEND_REQUEST_RECEIVED, FriendsService } from '../../../src/friends/friends.service';
import { setupDmIntEnv, signup } from '../dms/helpers';

it.each(['NOBODY', 'EVERYONE'] as const)(
  'rechecks %s after P2034 and commits only the authorized retry',
  async (policy) => {
    const env = await setupDmIntEnv();
    try {
      const { prisma, app, baseUrl } = env;
      const sender = await signup(baseUrl, 'sender');
      const target = await signup(baseUrl, 'target');
      let writes = 0;
      prisma.$use(async (params, next) => {
        const result = await next(params);
        if (
          params.model === 'OutboxEvent' &&
          params.action === 'create' &&
          params.args.data.eventType === FRIEND_REQUEST_RECEIVED &&
          ++writes === 1
        ) {
          // Commit the policy independently, then abort both writes in the first attempt.
          await prisma.userSettings.upsert({
            where: { userId: target.userId },
            create: { userId: target.userId, allowFriendRequests: policy },
            update: { allowFriendRequests: policy },
          });
          throw new Prisma.PrismaClientKnownRequestError('write conflict', {
            code: 'P2034',
            clientVersion: Prisma.prismaVersion.client,
          });
        }
        return result;
      });

      const request = app.get(FriendsService).requestByUsername(sender.userId, target.username);
      if (policy === 'NOBODY') {
        await expect(request).rejects.toMatchObject({ code: ErrorCode.FRIEND_REQUEST_BLOCKED });
      } else {
        await expect(request).resolves.toMatchObject({ status: 'PENDING' });
      }
      expect(writes).toBe(policy === 'NOBODY' ? 1 : 2);
      const rows = await prisma.friendship.findMany({ where: { requesterId: sender.userId } });
      expect(rows).toHaveLength(policy === 'NOBODY' ? 0 : 1);
      const events = await prisma.outboxEvent.findMany({
        where: { eventType: FRIEND_REQUEST_RECEIVED },
      });
      expect(events.map((event) => event.aggregateId)).toEqual(rows.map((row) => row.id));
    } finally {
      await env.stop();
    }
  },
);

it('commits both concurrent friend requests and exactly one outbox event per request', async () => {
  const env = await setupDmIntEnv();
  try {
    const { prisma, app, baseUrl } = env;
    const friends = app.get(FriendsService);
    const sender = await signup(baseUrl, 'sender');
    const targets = [await signup(baseUrl, 'first'), await signup(baseUrl, 'second')];

    // Both transactions must read the cap before either can insert. Let retries through.
    let inserts = 0;
    prisma.$use(async (params, next) => {
      if (params.model === 'Friendship' && params.action === 'create') {
        inserts++;
        await vi.waitFor(() => expect(inserts).toBeGreaterThanOrEqual(targets.length), {
          timeout: 3000,
        });
      }
      return next(params);
    });

    const results = await Promise.allSettled(
      targets.map((target) => friends.requestByUsername(sender.userId, target.username)),
    );
    expect(results.flatMap((r) => (r.status === 'rejected' ? [r.reason.code] : []))).toEqual([]);
    const rows = await prisma.friendship.findMany({
      where: { requesterId: sender.userId, status: 'PENDING' },
    });
    expect(rows.map((row) => row.addresseeId).sort()).toEqual(targets.map((t) => t.userId).sort());
    const events = await prisma.outboxEvent.findMany({
      where: { eventType: FRIEND_REQUEST_RECEIVED },
    });
    expect(events.map((event) => event.aggregateId).sort()).toEqual(
      rows.map((row) => row.id).sort(),
    );
  } finally {
    await env.stop();
  }
});
