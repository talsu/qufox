// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MobileSearchTab } from './MobileSearchTab';

vi.mock('../../features/workspaces/useWorkspaces', () => ({ useMyWorkspaces: () => ({}) }));
vi.mock('../../features/search/useSearch', () => ({ useSearch: () => ({}) }));
vi.mock('./MobileTabBar', () => ({ MobileTabBar: () => null }));

function typeSearch(path: string) {
  vi.useFakeTimers();
  window.history.replaceState(null, '', path);
  render(
    <BrowserRouter>
      <Routes>
        <Route path="/search" element={<MobileSearchTab />} />
      </Routes>
    </BrowserRouter>,
  );
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'hello' } });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, '', '/');
});

describe('MobileSearchTab', () => {
  it.each(['/search/', '/Search'])('syncs typed queries on %s after the debounce', (path) => {
    typeSearch(path);
    expect(window.location.search).toBe('');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(window.location.search).toBe('?q=hello');
    expect(screen.getByText('결과가 없습니다')).toBeTruthy();
  });

  it('does not overwrite a newer history entry on the same search path', () => {
    typeSearch('/search');
    window.history.pushState(null, '', '/search?q=newer');
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(window.location.search).toBe('?q=newer');
    expect(screen.getByText('메시지를 검색하세요')).toBeTruthy();
  });
});
