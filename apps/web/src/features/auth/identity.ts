/**
 * Qufox Identity 로그인. 빌드할 때 VITE_ACCOUNT_URL을 넣으면 켜진다(운영 배포: deploy.yml).
 * 값이 없으면 개발·테스트용 자체 로그인을 쓴다. 서버의 IDENTITY_ISSUER와 함께 켜고 끈다.
 */
export function accountUrl(): string {
  return ((import.meta.env?.VITE_ACCOUNT_URL as string | undefined) ?? '').replace(/\/$/, '');
}
export const identityLogin = (): boolean => accountUrl() !== '';

export function signInUrl(from: string, options: { fresh?: boolean; restore?: boolean } = {}) {
  const query = new URLSearchParams({ from });
  if (options.fresh) query.set('fresh', '1');
  if (options.restore) query.set('restore', '1');
  const base = (import.meta.env?.VITE_API_URL as string | undefined) ?? '/api';
  return `${base}/auth/identity/start?${query}`;
}

/** 되돌릴 수 없는 작업 전에 서버가 재로그인을 요구하면 로그인 후 이 화면으로 돌아온다. */
export function reauthenticate(error: unknown): boolean {
  if ((error as { errorCode?: string }).errorCode !== 'REAUTH_REQUIRED') return false;
  window.location.assign(
    signInUrl(window.location.pathname + window.location.search, { fresh: true }),
  );
  return true;
}
