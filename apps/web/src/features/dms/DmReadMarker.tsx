import { useEffect, useRef } from 'react';
import { WS_EVENTS, type MessageDto } from '@qufox/shared-types';
import { getSocket } from '../../lib/socket';
import { OPTIMISTIC_PREFIX } from '../messages/sendState';

// Mount only on the last row of the viewer-filtered DM history. A virtualized
// row can be mounted in overscan without its bottom ever coming into view.
export function DmReadMarker({
  channelId,
  message,
}: {
  channelId: string;
  message: Pick<MessageDto, 'id' | 'channelId' | 'deleted'>;
}) {
  const marker = useRef<HTMLSpanElement>(null);
  const { id, channelId: sourceId, deleted } = message;
  useEffect(() => {
    const target = marker.current;
    const socket = getSocket();
    if (
      !target ||
      !socket ||
      sourceId !== channelId ||
      deleted ||
      id.startsWith(OPTIMISTIC_PREFIX)
    ) {
      return;
    }

    let sent = false;
    let observer: IntersectionObserver | undefined;
    const foreground = () => document.visibilityState === 'visible' && document.hasFocus();
    const onIntersection: IntersectionObserverCallback = (entries, source) => {
      const entry = entries.at(-1);
      if (
        source !== observer ||
        sent ||
        !entry?.isIntersecting ||
        entry.intersectionRatio <= 0 ||
        !target.isConnected ||
        !foreground() ||
        !socket.connected ||
        socket !== getSocket()
      )
        return;
      sent = true;
      source.disconnect();
      socket.emit('channel:read', { channelId, lastReadMessageId: id });
    };
    const recheck = () => {
      // Discard queued observations from the previous foreground period.
      observer?.disconnect();
      observer = undefined;
      if (!sent && foreground()) {
        observer = new IntersectionObserver(onIntersection, { threshold: 0.5 });
        observer.observe(target);
      }
    };
    // Transport connect can precede server membership initialization. Retry
    // only after a fresh visibility check on connection:ready, never offline.
    const onReady = () => {
      sent = false;
      recheck();
    };
    socket.on(WS_EVENTS.CONNECTION_READY, onReady);
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('focus', recheck);
    window.addEventListener('blur', recheck);
    recheck();
    return () => {
      observer?.disconnect();
      observer = undefined;
      socket.off(WS_EVENTS.CONNECTION_READY, onReady);
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('focus', recheck);
      window.removeEventListener('blur', recheck);
    };
  }, [channelId, sourceId, id, deleted]);

  return (
    <span
      ref={marker}
      aria-hidden
      className="pointer-events-none absolute bottom-0 left-0 h-px w-px"
    />
  );
}
