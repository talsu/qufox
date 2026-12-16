// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { AccountSettingsPage } from './AccountSettingsPage';
const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api', () => ({ apiRequest: api }));
vi.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ user: { emailVerified: true } }) }));
vi.mock('./useSecurity', () => ({
  useTwoFactorStatus: () => ({}),
  useChangeEmail: () => ({}),
  useChangePassword: () => ({}),
}));
vi.mock('./SessionsSection', () => ({ SessionsSection: () => null }));
vi.mock('./TotpSetupWizard', () => ({ TotpSetupWizard: () => null }));
vi.mock('./TotpDisableModal', () => ({ TotpDisableModal: () => null }));
vi.mock('@simplewebauthn/browser', () => ({
  startRegistration: async () => ({ id: 'new' }),
  startAuthentication: async () => ({ id: 'proof' }),
}));
afterEach(cleanup);
it('복구 코드를 따로 저장하고 확인한 뒤에만 패스키를 활성화한다', async () => {
  api
    .mockResolvedValueOnce({ enabled: false, available: true })
    .mockResolvedValueOnce({ challenge: 'create' })
    .mockResolvedValueOnce({ passkey: { challenge: 'sign' }, recoveryCode: 'saved-code' })
    .mockResolvedValueOnce({ enabled: true });
  render(<AccountSettingsPage />);
  fireEvent.change(await screen.findByLabelText('패스키 등록용 현재 비밀번호'), {
    target: { value: 'fixture' },
  });
  fireEvent.click(screen.getByText('패스키 등록'));
  expect(await screen.findByText('saved-code')).toBeTruthy();
  expect(api).toHaveBeenCalledTimes(3);
  fireEvent.change(screen.getByLabelText('저장한 복구 코드 확인'), {
    target: { value: 'saved-code' },
  });
  fireEvent.click(screen.getByText('패스키 확인 및 활성화'));
  expect(await screen.findByText('패스키 사용 중')).toBeTruthy();
  expect(api).toHaveBeenLastCalledWith(
    '/auth/passkey/activate',
    expect.objectContaining({
      body: { challenge: 'sign', credential: { id: 'proof' }, recoveryCode: 'saved-code' },
    }),
  );
});
