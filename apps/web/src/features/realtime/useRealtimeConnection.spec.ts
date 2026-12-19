import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { resolveMentionUrl } from './useRealtimeConnection';

describe('resolveMentionUrl', () => {
  const mention = { workspaceId: 'w1', channelId: 'c1', messageId: 'm&1' };

  it('uses the workspace and channel lists populated by the desktop shell', () => {
    const qc = new QueryClient();
    // Match useMyWorkspaces and useChannelList, not the invalidation prefixes.
    qc.setQueryData(['workspaces', 'mine'], { workspaces: [{ id: 'w1', slug: 'team' }] });
    qc.setQueryData(['channels', 'w1'], {
      uncategorized: [{ id: 'c1', name: 'general' }],
      categories: [{ channels: [{ id: 'c2', name: 'design' }] }],
    });
    expect(resolveMentionUrl(qc, mention)).toBe('/w/team/general?msg=m%261');
    expect(resolveMentionUrl(qc, { ...mention, channelId: 'c2' })).toBe('/w/team/design?msg=m%261');
    expect(resolveMentionUrl(qc, { ...mention, channelId: 'missing' })).toBeNull();
  });

  it('leaves the toast non-interactive until both lists are available for this workspace', () => {
    const qc = new QueryClient();
    expect(resolveMentionUrl(qc, mention)).toBeNull();
    qc.setQueryData(['workspaces', 'mine'], { workspaces: [{ id: 'w1', slug: 'team' }] });
    qc.setQueryData(['channels', 'w2'], {
      uncategorized: [{ id: 'c1', name: 'other' }],
      categories: [],
    });
    expect(resolveMentionUrl(qc, mention)).toBeNull();
  });
});
