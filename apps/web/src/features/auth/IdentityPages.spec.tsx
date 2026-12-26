// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api', () => ({ apiRequest: api }));
vi.mock('../../design-system/brand/BrandMark', () => ({ BrandMark: () => <div /> }));
import { IdentityLogin, IdentitySignup } from './IdentityPages';
import { identityLogin } from './identity';

const show = (page: JSX.Element, at: string) =>
  render(<MemoryRouter initialEntries={[at]}>{page}</MemoryRouter>);
const href = (id: string) => screen.getByTestId(id).getAttribute('href');

beforeEach(() => {
  vi.stubEnv('VITE_ACCOUNT_URL', 'https://account.example.test');
  api.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

it('is off unless the build names an account site', () => {
  expect(identityLogin()).toBe(true);
  vi.stubEnv('VITE_ACCOUNT_URL', '');
  expect(identityLogin()).toBe(false);
});

it('keeps the invite link through sign-in and has no password field', () => {
  show(<IdentityLogin />, '/login?from=/invite/abc');
  expect(href('identity-login')).toBe('/api/auth/identity/start?from=%2Finvite%2Fabc');
  expect(href('identity-switch')).toContain('fresh=1');
  expect(document.querySelector('input')).toBeNull();
});

it('links the logo to the home page without being sent back to the app', () => {
  show(<IdentityLogin />, '/login');
  expect(screen.getByRole('link', { name: 'Qufox 홈' }).getAttribute('href')).toBe('/?home');
});

it('offers recovery for a deactivated account', () => {
  show(<IdentityLogin />, '/login?error=deactivated&from=/dm');
  expect(screen.getByRole('alert').textContent).toContain('비활성화된 계정');
  expect(href('identity-login')).toContain('restore=1');
});

it('asks a new person only for a username, and explains a taken one', async () => {
  api.mockResolvedValueOnce({ email: 'new@example.test' });
  show(<IdentitySignup />, '/signup?from=/invite/abc');
  const field = await screen.findByTestId('identity-username');
  fireEvent.change(field, { target: { value: '한글' } });
  fireEvent.click(screen.getByTestId('identity-complete'));
  expect(screen.getByRole('alert').textContent).toContain('2~32자');
  expect(api).toHaveBeenCalledTimes(1);
  api.mockRejectedValueOnce(Object.assign(new Error(), { errorCode: 'AUTH_USERNAME_TAKEN' }));
  fireEvent.change(field, { target: { value: 'fox' } });
  fireEvent.click(screen.getByTestId('identity-complete'));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('이미 사용 중'));
  expect(api.mock.calls[1]![1].body).toEqual({ username: 'fox', inviteCode: 'abc' });
});

it('shows sign-in when there is nothing to complete', async () => {
  api.mockResolvedValueOnce({ email: null });
  show(<IdentitySignup />, '/signup?from=/invite/abc');
  await screen.findByTestId('identity-login');
  expect(href('identity-login')).toContain('invite');
});
