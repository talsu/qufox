// @vitest-environment jsdom
import { EventEmitter } from 'node:events';
import type { Socket } from 'socket.io-client';
import { renderHook, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { apiRequest } from '../../lib/api';
import { useBadgeStore } from './badgeStore';
import { useBadgeResync } from './useBadgeResync';

vi.mock('../../lib/api', () => ({ apiRequest: vi.fn() }));

afterEach(() => {
  cleanup();
  useBadgeStore.getState().reset();
  vi.useRealTimers();
  vi.resetAllMocks();
});

it('refreshes inactive workspace counts on ordinary messages without counting muted traffic', async () => {
  vi.useFakeTimers();
  const socket = new EventEmitter();
  const counts = (unreadCount: number) => ({
    workspaces: [{ workspaceId: 'other', unreadCount, mentionCount: 0 }],
  });
  vi.mocked(apiRequest).mockResolvedValueOnce(counts(0)).mockResolvedValueOnce(counts(1));
  const { unmount } = renderHook(() => useBadgeResync(socket as unknown as Socket));
  await vi.advanceTimersByTimeAsync(500);
  expect(useBadgeStore.getState().byWorkspace.other.unreadCount).toBe(0);
  for (const channelId of ['muted', 'general']) {
    socket.emit('message.created', { workspaceId: 'other', channelId });
  }
  await vi.advanceTimersByTimeAsync(500);
  expect(apiRequest).toHaveBeenCalledTimes(2);
  expect(apiRequest).toHaveBeenLastCalledWith('/me/notification-badges');
  expect(useBadgeStore.getState().byWorkspace.other).toMatchObject({
    unreadCount: 1,
    mentionCount: 0,
  });
  unmount();
  expect(socket.listenerCount('message.created')).toBe(0);
});
