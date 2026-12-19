import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import type { MessageDto } from '@qufox/shared-types';
import { apiRequest } from '../../lib/api';
import { useNotifications } from '../../stores/notification-store';
import { listChannels } from '../channels/api';
import { useMyWorkspaces } from '../workspaces/useWorkspaces';
import { ACTIVITY_TOAST, resolveActivityClick } from './activityClick';
import { useMarkActivityRead, type ActivityRow } from './useActivity';

// /activity may have no channel cache. Recheck visibility at click time rather
// than putting a stale private channel name or an inaccessible ID in the URL.
export function useOpenActivity() {
  const navigate = useNavigate();
  const { data: mine } = useMyWorkspaces();
  const markRead = useMarkActivityRead();
  const pushToast = useNotifications((s) => s.push);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [navigate],
  );

  return async (row: ActivityRow): Promise<void> => {
    const click = ++generation.current;
    const warn = (title: string) => {
      if (click === generation.current) pushToast({ variant: 'warning', title, ttlMs: 4000 });
    };
    markRead.mutate(row.activityKey);
    const slug = mine?.workspaces.find((w) => w.id === row.workspaceId)?.slug;
    try {
      const channels =
        slug && row.channelId && row.kind !== 'direct' && row.kind !== 'friend_request'
          ? await listChannels(row.workspaceId)
          : undefined;
      if (click !== generation.current) return;
      const channel =
        channels &&
        [...channels.uncategorized, ...channels.categories.flatMap((c) => c.channels)].find(
          (c) => c.id === row.channelId,
        );
      const action = resolveActivityClick(row, channel && { accessible: true });
      if (action.type === 'noop') return;
      if (action.type === 'dm-open') {
        navigate(`/dm/${encodeURIComponent(action.otherUserId)}`);
        return;
      }
      if (action.type === 'no-access') return warn(ACTIVITY_TOAST.noAccess);
      if (!slug || !channel || action.type === 'channel-not-found')
        return warn(ACTIVITY_TOAST.channelNotFound);

      // Mentions and reactions can also point at replies. Only the parent is
      // in the channel timeline; open its thread to show the source reply.
      const { message } = await apiRequest<{ message: MessageDto }>(
        `/workspaces/${action.workspaceId}/channels/${channel.id}/messages/${encodeURIComponent(action.messageId)}`,
      );
      if (click !== generation.current) return;
      if (message.deleted || message.id !== action.messageId)
        return warn('메시지를 찾을 수 없습니다');
      const params = new URLSearchParams({ msg: message.parentMessageId ?? message.id });
      if (message.parentMessageId) params.set('thread', message.parentMessageId);
      navigate(`/w/${encodeURIComponent(slug)}/${encodeURIComponent(channel.name)}?${params}`);
    } catch (error) {
      const status = (error as { status?: number })?.status;
      warn(status === 403 ? ACTIVITY_TOAST.noAccess : '메시지를 열 수 없습니다');
    }
  };
}
