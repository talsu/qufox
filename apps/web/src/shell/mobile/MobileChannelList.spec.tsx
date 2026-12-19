// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { MobileChannelList } from './MobileChannelList';

afterEach(cleanup);

it('워크스페이스 추가 링크의 접근 가능한 이름에 화면 문구와 대상을 포함한다', () => {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MobileChannelList
          workspace={{ id: 'ws', name: 'Test', slug: 'test' }}
          workspaces={[]}
          activeChannelName={null}
          onPick={vi.fn()}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  const link = screen.getByRole('link', { name: '워크스페이스 추가' });
  expect(link.textContent?.trim()).toBe('추가');
  expect(link.getAttribute('href')).toBe('/w/new');
});
