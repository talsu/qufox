// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DEFAULT_APPEARANCE, type AppearanceSettings } from '@qufox/shared-types';
import { ThemeProvider } from '../../design-system/theme/ThemeProvider';

const api = vi.fn();
vi.mock('../../lib/api', () => ({ apiRequest: (...args: unknown[]) => api(...args) }));

import { useAppearanceSettings, useUpdateAppearanceSettings } from './useAppearanceSettings';

const KEY = 'qufox:theme';
const shown = (): string | undefined => document.documentElement.dataset.theme;

beforeEach(() => {
  localStorage.clear();
  api.mockReset();
  window.matchMedia = vi.fn().mockReturnValue({
    matches: true, // 기기는 라이트
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});
afterEach(cleanup);

async function signIn(browser: string | null, account: Partial<AppearanceSettings>) {
  if (browser) localStorage.setItem(KEY, browser);
  api.mockResolvedValueOnce({ ...DEFAULT_APPEARANCE, ...account });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const hook = renderHook(
    () => ({ query: useAppearanceSettings(), update: useUpdateAppearanceSettings() }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>
          <ThemeProvider>{children}</ThemeProvider>
        </QueryClientProvider>
      ),
    },
  );
  await waitFor(() => expect(hook.result.current.query.isSuccess).toBe(true));
  return hook.result;
}

it.each([
  ['light', { themeChosen: false }, 'light', 'light'],
  ['system', { themeChosen: false }, 'light', 'system'],
  ['dark', { themeChosen: false }, 'dark', 'dark'],
  [null, { themeChosen: false }, 'dark', null],
  ['light', { theme: 'DARK', themeChosen: true }, 'dark', 'dark'],
  ['dark', { theme: 'LIGHT', themeChosen: true }, 'light', 'light'],
  ['dark', { theme: 'SYSTEM', themeChosen: true }, 'light', 'system'],
  // 이전 API 는 themeChosen 을 보내지 않는다. 종전처럼 계정 값을 따른다.
  ['light', { theme: 'DARK' }, 'dark', 'dark'],
] as const)('browser %s + account %o shows %s', async (browser, account, theme, stored) => {
  await signIn(browser, account);
  await waitFor(() => expect(shown()).toBe(theme));
  expect(localStorage.getItem(KEY)).toBe(stored);
});

it('choosing dark applies even though the account default was already dark', async () => {
  const result = await signIn('light', { themeChosen: false });
  api.mockResolvedValueOnce({ ...DEFAULT_APPEARANCE, themeChosen: true });
  await act(() => result.current.update.mutateAsync({ theme: 'DARK' }));
  expect(shown()).toBe('dark');
  expect(localStorage.getItem(KEY)).toBe('dark');
});

it('saving another setting keeps the browser theme', async () => {
  const result = await signIn('light', { themeChosen: false });
  api.mockResolvedValueOnce({ ...DEFAULT_APPEARANCE, density: 'COMPACT', themeChosen: false });
  await act(() => result.current.update.mutateAsync({ density: 'COMPACT' }));
  expect(shown()).toBe('light');
  expect(localStorage.getItem(KEY)).toBe('light');
});

it('a failed save puts the browser theme back', async () => {
  const result = await signIn('system', { themeChosen: false });
  api.mockRejectedValueOnce(new Error('offline'));
  await act(() => result.current.update.mutateAsync({ theme: 'DARK' }).catch(() => undefined));
  expect(shown()).toBe('light');
  expect(localStorage.getItem(KEY)).toBe('system');
});
