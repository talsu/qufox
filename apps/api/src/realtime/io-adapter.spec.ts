import { Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { afterEach, expect, it, vi } from 'vitest';
import { RedisIoAdapter } from './io-adapter';

afterEach(() => {
  vi.restoreAllMocks();
});

it.each([false, true])(
  'finishes adapter disposal after QUIT fails (disconnect throws: %s)',
  async (throws) => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const dispose = vi.spyOn(IoAdapter.prototype, 'dispose');
    const pub = {
      ping: vi.fn(),
      quit: vi.fn().mockRejectedValue(new Error('private-url')),
      disconnect: vi.fn(() => {
        if (throws) throw new Error('private-url');
      }),
    };
    const sub = { ping: vi.fn(), quit: vi.fn().mockResolvedValue('OK'), disconnect: vi.fn() };
    const duplicate = vi.fn().mockReturnValueOnce(pub).mockReturnValueOnce(sub);
    const adapter = new RedisIoAdapter({ get: () => ({ duplicate }) } as never);
    await adapter.connectToRedis();
    await expect(adapter.dispose()).resolves.toBeUndefined();
    expect(pub.disconnect).toHaveBeenCalledOnce();
    expect(sub.quit).toHaveBeenCalledOnce();
    expect(sub.disconnect).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledTimes(throws ? 2 : 1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private-url');
  },
);
