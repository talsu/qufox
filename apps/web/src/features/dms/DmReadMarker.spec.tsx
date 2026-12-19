// @vitest-environment jsdom
import { EventEmitter } from 'node:events';
import { cleanup, render } from '@testing-library/react';
import type { Socket } from 'socket.io-client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getSocket } from '../../lib/socket';
import { DmReadMarker } from './DmReadMarker';

vi.mock('../../lib/socket', () => ({ getSocket: vi.fn() }));

const tail = { channelId: 'dm', id: 'real', deleted: false };
let report: (_visible: boolean) => void;
let socket: EventEmitter & { connected: boolean };
const ack = vi.fn();

beforeEach(() => {
  socket = Object.assign(new EventEmitter(), { connected: true });
  socket.on('channel:read', ack);
  vi.mocked(getSocket).mockReturnValue(socket as unknown as Socket);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        report = (visible) =>
          callback(
            [
              {
                isIntersecting: visible,
                intersectionRatio: visible ? 1 : 0,
              } as IntersectionObserverEntry,
            ],
            this as unknown as IntersectionObserver,
          );
      }
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  ack.mockClear();
});

it('only acknowledges the visible DM tail in a focused foreground tab', () => {
  render(<DmReadMarker channelId="dm" message={tail} />);
  report(false);
  vi.mocked(document.hasFocus).mockReturnValue(false);
  report(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  vi.mocked(document.hasFocus).mockReturnValue(true);
  report(true);
  expect(ack).not.toHaveBeenCalled();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  report(true);
  window.dispatchEvent(new Event('focus'));
  report(true);
  expect(ack).toHaveBeenCalledTimes(1);
  expect(ack).toHaveBeenCalledWith({ channelId: 'dm', lastReadMessageId: 'real' });
});

it('does not buffer while disconnected and rechecks visibility on ready', () => {
  socket.connected = false;
  const { unmount } = render(<DmReadMarker channelId="dm" message={tail} />);
  report(true);
  expect(ack).not.toHaveBeenCalled();
  socket.connected = true;
  socket.emit('connection:ready');
  report(false);
  expect(ack).not.toHaveBeenCalled();
  report(true);
  expect(ack).toHaveBeenCalledTimes(1);
  unmount();
  expect(socket.listenerCount('connection:ready')).toBe(0);
});

it('ignores pre-blur observations and never sends to a replacement session', () => {
  render(<DmReadMarker channelId="dm" message={tail} />);
  const beforeBlur = report;
  vi.mocked(document.hasFocus).mockReturnValue(false);
  window.dispatchEvent(new Event('blur'));
  vi.mocked(document.hasFocus).mockReturnValue(true);
  window.dispatchEvent(new Event('focus'));
  beforeBlur(true);
  expect(ack).not.toHaveBeenCalled();
  vi.mocked(getSocket).mockReturnValue(null);
  report(true);
  expect(ack).not.toHaveBeenCalled();
});

it('rejects stale callbacks and optimistic, deleted or cross-channel rows', () => {
  const { rerender } = render(<DmReadMarker channelId="dm" message={tail} />);
  const stale = report;
  for (const message of [
    { ...tail, id: 'tmp-1' },
    { ...tail, deleted: true },
    { ...tail, channelId: 'other' },
  ]) {
    rerender(<DmReadMarker channelId="dm" message={message} />);
    report(true);
  }
  rerender(<DmReadMarker channelId="dm" message={{ ...tail, id: 'next' }} />);
  stale(true);
  expect(ack).not.toHaveBeenCalled();
  report(true);
  expect(ack).toHaveBeenCalledWith({ channelId: 'dm', lastReadMessageId: 'next' });
});
