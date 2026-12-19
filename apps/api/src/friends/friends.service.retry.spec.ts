import { Prisma } from '@prisma/client';
import { expect, it, vi } from 'vitest';
import { ErrorCode } from '../common/errors/error-code.enum';
import type { OutboxService } from '../common/outbox/outbox.service';
import type { PrismaService } from '../prisma/prisma.module';
import { FriendsService } from './friends.service';

function fixture() {
  const conflict = new Prisma.PrismaClientKnownRequestError('write conflict', {
    code: 'P2034',
    clientVersion: Prisma.prismaVersion.client,
  });
  const count = vi.fn().mockResolvedValue(0);
  const create = vi.fn().mockRejectedValue(conflict);
  const settings = vi.fn().mockResolvedValue(null);
  const membership = vi.fn().mockResolvedValue(null);
  const tx = {
    friendship: { count, create },
    userSettings: { findUnique: settings },
    workspaceMember: { findFirst: membership },
  };
  const transaction = vi.fn((fn: (_client: typeof tx) => Promise<unknown>) => fn(tx));
  const prisma = {
    user: { findUnique: async () => ({ id: 'target', username: 'target' }) },
    userSettings: { findUnique: async () => null },
    friendship: { findFirst: async () => null },
    $transaction: transaction,
  } as unknown as PrismaService;
  const record = vi.fn();
  const friends = new FriendsService(prisma, { record } as unknown as OutboxService);
  return { friends, conflict, transaction, count, create, record, settings, membership };
}

it('blocks the retry when the last shared workspace is lost', async () => {
  const { friends, settings, membership, create, record, transaction } = fixture();
  settings.mockResolvedValue({ allowFriendRequests: 'MUTUAL_WORKSPACE' });
  membership.mockResolvedValueOnce({ workspaceId: 'shared' });
  await expect(friends.requestByUsername('me', 'target')).rejects.toMatchObject({
    code: ErrorCode.FRIEND_REQUEST_BLOCKED,
  });
  expect(transaction).toHaveBeenCalledTimes(2);
  expect(settings).toHaveBeenCalledTimes(2);
  expect(membership).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenCalledTimes(1);
  expect(record).not.toHaveBeenCalled();
});

it('propagates persistent P2034 after three retries, always using Serializable', async () => {
  const { friends, conflict, transaction, settings } = fixture();
  await expect(friends.requestByUsername('me', 'target')).rejects.toBe(conflict);
  expect(transaction).toHaveBeenCalledTimes(4);
  expect(settings).toHaveBeenCalledTimes(4);
  for (let n = 1; n <= 4; n++) {
    expect(transaction).toHaveBeenNthCalledWith(n, expect.any(Function), {
      isolationLevel: 'Serializable',
    });
  }
});

it('rechecks the cap on retry and stops immediately when reached', async () => {
  const { friends, count, create, record, transaction } = fixture();
  count.mockResolvedValueOnce(999).mockResolvedValue(1000);
  await expect(friends.requestByUsername('me', 'target')).rejects.toMatchObject({
    code: ErrorCode.FRIEND_CAP_REACHED,
  });
  expect(transaction).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenCalledTimes(1);
  expect(record).not.toHaveBeenCalled();
});
