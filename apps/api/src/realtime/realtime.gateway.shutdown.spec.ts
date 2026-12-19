import { Logger } from '@nestjs/common';
import type { Socket } from 'socket.io';
import { afterEach, expect, it, vi } from 'vitest';
import { RealtimeGateway } from './realtime.gateway';

afterEach(() => {
  vi.restoreAllMocks();
});

it('contains disconnect errors and waits for the remaining socket before shutdown', async () => {
  const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const presence = {
    unregister: vi
      .fn()
      .mockRejectedValueOnce(new Error('private-session'))
      .mockImplementation(async () => {
        await pending;
        return { lastSessionGone: false };
      }),
    expireSubscriptions: vi.fn(),
  };
  const gateway = new RealtimeGateway(
    {} as never,
    {} as never,
    presence as never,
    {} as never,
    {} as never,
    {} as never,
    { dropForUser: async () => [] } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const socket = (id: string) =>
    ({
      id,
      data: {
        state: {
          user: { userId: 'user', sessionId: id },
          workspaceIds: [],
          channelIds: [],
          temporaryWorkspaceIds: [],
        },
      },
    }) as Socket;
  const failed = gateway.handleDisconnect(socket('private-session'));
  gateway.onModuleDestroy();
  const slow = gateway.handleDisconnect(socket('slow'));
  const finished = vi.fn();
  const shutdown = gateway.onApplicationShutdown().finally(finished);
  const results = Promise.allSettled([failed, slow, shutdown]);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(finished).not.toHaveBeenCalled();
  release();
  expect((await results).map((result) => result.status)).toEqual([
    'fulfilled',
    'fulfilled',
    'fulfilled',
  ]);
  expect(presence.expireSubscriptions).toHaveBeenCalledWith('slow');
  expect(warn).toHaveBeenCalledOnce();
  expect(JSON.stringify(warn.mock.calls)).not.toContain('private-session');
});
