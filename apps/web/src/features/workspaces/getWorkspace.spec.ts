import { expect, it, vi } from 'vitest';
import { apiRequest } from '../../lib/api';
import { getWorkspace } from './api';

vi.mock('../../lib/api', () => ({ apiRequest: vi.fn() }));

it('기본 채널 생성자 CTA에 필요한 채널 ID와 내 역할을 함께 반환한다', async () => {
  const workspace = { id: 'ws', defaultChannelId: 'general-id' };
  vi.mocked(apiRequest).mockResolvedValueOnce({ workspace, myRole: 'OWNER' });
  const detail = await getWorkspace('ws');
  expect(apiRequest).toHaveBeenCalledWith('/workspaces/ws');
  expect(detail).toEqual({ ...workspace, myRole: 'OWNER' });
});
