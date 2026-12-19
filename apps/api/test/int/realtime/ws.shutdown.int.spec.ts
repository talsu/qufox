import Redis from 'ioredis';
import { expect, it, vi } from 'vitest';
import { PresenceService } from '../../../src/realtime/presence/presence.service';
import { connectReady, seedRtStack, setupRtIntEnv } from './helpers';

it('finishes live socket cleanup before quitting the shared Redis client', async () => {
  const env = await setupRtIntEnv();
  const events: string[] = [];
  try {
    const { owner } = await seedRtStack(env.baseUrl);
    const presence = env.app.get(PresenceService);
    const expire = presence.expireSubscriptions.bind(presence);
    vi.spyOn(presence, 'expireSubscriptions').mockImplementation(async (id) => {
      const result = await expire(id);
      events.push('expired');
      return result;
    });
    const quit = env.redis.quit.bind(env.redis);
    vi.spyOn(env.redis, 'quit').mockImplementation(() => {
      events.push('quit');
      return quit();
    });
    await connectReady(env.wsUrl, owner.accessToken);
  } finally {
    await env.stop();
  }
  expect(events).toEqual(['expired', 'quit']);
}, 240_000);

it('closes both dedicated adapter connections on application shutdown', async () => {
  const duplicate = vi.spyOn(Redis.prototype, 'duplicate');
  try {
    const env = await setupRtIntEnv();
    const clients = duplicate.mock.results.flatMap((result, index) =>
      result.type === 'return' && duplicate.mock.contexts[index] === env.redis
        ? [result.value]
        : [],
    );
    await env.stop();
    expect(clients).toHaveLength(2);
    await vi.waitFor(() => expect(clients.map((client) => client.status)).toEqual(['end', 'end']));
  } finally {
    duplicate.mockRestore();
  }
}, 240_000);
