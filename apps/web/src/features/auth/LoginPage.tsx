import {
  startAuthentication,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { LoginRequest, LoginRequestSchema } from '@qufox/shared-types';
import { Button, Input, Icon } from '../../design-system/primitives';
import { BrandMark } from '../../design-system/brand/BrandMark';
import { useAuth } from './AuthProvider';
import { useReactivateAccount } from '../settings/useSecurity';
// 072 백로그 S-H (N6-3): 강제 로그아웃 사유 1회 소비(만료/무효화 안내 배너).
import { consumeSessionEndedReason, type SessionEndReason } from '../../lib/sessionEndNotice';
import { APP_HOME } from '../../lib/appHome';

export function LoginPage(): JSX.Element {
  const { login } = useAuth();
  const [pending, setPending] = useState<PublicKeyCredentialRequestOptionsJSON>();
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const navigate = useNavigate();
  const location = useLocation();
  const reactivate = useReactivateAccount();
  const [serverError, setServerError] = useState<string | null>(null);
  // S77c (D14 / FR-PS-16): 비활성 계정 로그인 시 서버가 ACCOUNT_DEACTIVATED 로 응답한다. 그러면 입력한
  // 자격증명을 보관해 "계정 복구" CTA 로 reactivate 를 호출한다(자격증명은 이미 서버가 검증함).
  const [deactivated, setDeactivated] = useState<{ email: string; password: string } | null>(null);
  // 072 백로그 S-H (N6-3): 직전 강제 로그아웃 사유를 1회 읽어(소비) 안내 배너로 띄운다.
  // mount 시 1회만 — lazy initializer 로 sessionStorage 를 읽고 비운다(재렌더 시 재소비 방지).
  const [sessionEnded] = useState<SessionEndReason | null>(() => consumeSessionEndedReason());
  // CF8 (a11y HIGH-03): ACCOUNT_DEACTIVATED 안내가 뜨면 "계정 복구" 버튼으로 포커스를 옮겨 SR/키보드
  // 사용자가 복구 어포던스를 즉시 만나게 한다(role="alert" 통지 직후 액션으로 이동).
  const reactivateRef = useRef<HTMLButtonElement | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginRequest>({ resolver: zodResolver(LoginRequestSchema) });

  useEffect(() => {
    if (deactivated) reactivateRef.current?.focus();
  }, [deactivated]);

  const from =
    (location.state as { from?: { pathname?: string } } | null)?.from?.pathname ?? APP_HOME;

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    setDeactivated(null);
    try {
      await login(values);
      navigate(from, { replace: true });
    } catch (e) {
      const options = (e as { passkey?: PublicKeyCredentialRequestOptionsJSON }).passkey;
      if (options) {
        setPending(options);
        setDeactivated(null);
        return;
      }
      const err = e as Error & { errorCode?: string };
      if (err.errorCode === 'ACCOUNT_DEACTIVATED') {
        // 복구 CTA 분기 — 자격증명을 보관(서버가 이미 검증)하고 안내 문구를 띄운다.
        setDeactivated({ email: values.email, password: values.password });
        return;
      }
      setServerError(err.message);
    }
  });

  async function finish(recover: boolean) {
    if (!pending || busy) return;
    setBusy(true);
    setServerError(null);
    let submitted = false;
    try {
      const proof = recover
        ? { recoveryCode: code.trim() }
        : { credential: await startAuthentication({ optionsJSON: pending }) };
      submitted = true;
      await login({ challenge: pending.challenge, ...proof });
      navigate(from, { replace: true });
    } catch {
      if (submitted) {
        setPending(undefined);
        setCode('');
        setServerError('인증에 실패했거나 시간이 만료되었습니다. 다시 로그인하세요.');
      } else setServerError('패스키 인증을 취소했거나 지원하지 않는 기기입니다.');
    } finally {
      setBusy(false);
    }
  }
  const onReactivate = async (): Promise<void> => {
    if (!deactivated) return;
    setServerError(null);
    try {
      await reactivate.mutateAsync({ email: deactivated.email, password: deactivated.password });
      // 복구 성공 → 다시 로그인 시도(이제 활성 상태).
      await login({ email: deactivated.email, password: deactivated.password });
      navigate(from, { replace: true });
    } catch (e) {
      const options = (e as { passkey?: PublicKeyCredentialRequestOptionsJSON }).passkey;
      if (options) {
        setPending(options);
        setDeactivated(null);
        return;
      }
      setServerError((e as Error).message);
    }
  };

  return (
    <main className="flex min-h-full items-center justify-center bg-background p-[var(--s-6)]">
      <section
        className="w-full max-w-md p-[var(--s-9)]"
        style={{
          background: 'var(--bg-elevated)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--r-xl)',
          boxShadow: 'var(--elev-2)',
        }}
      >
        {/* AUTH-1 (PRD D18 / FR-AUTH-17): 심볼+eyebrow+제목+부제목을 세로 중앙 정렬 블록으로
            묶어 카드 상단에 둔다(로그인 목업). 폼 필드는 아래에서 좌측 정렬을 유지한다. */}
        <div className="mb-[var(--s-7)] flex flex-col items-center text-center">
          {/* a11y(HIGH-3): 바로 뒤 eyebrow "qufox · sign in" 가 맥락을 주므로 심볼은 장식
              처리(decorative)해 "qufox, qufox sign in" 중복 낭독을 피한다(WCAG 1.1.1). */}
          <BrandMark variant="symbol" size={56} decorative className="mb-[var(--s-5)]" />
          <div className="qf-eyebrow mb-[var(--s-3)]">qufox · sign in</div>
          <h1 className="text-[length:var(--fs-24)] font-semibold tracking-[var(--tracking-tight)] text-text-strong">
            다시 만나서 반가워요
          </h1>
          <p className="mt-[var(--s-2)] text-[length:var(--fs-13)] text-text-muted">
            바로 대화를 이어가세요.
          </p>
        </div>
        {/* 072 백로그 S-H (N6-3): 비자발적 세션 종료 안내(만료/다른 기기·관리자 무효화). */}
        {sessionEnded && (
          <div
            data-testid="login-session-notice"
            data-reason={sessionEnded}
            role="status"
            className="qf-notice qf-notice--info mb-[var(--s-5)]"
          >
            <Icon name="info" className="qf-notice__icon" aria-hidden />
            <div className="qf-notice__body">
              <p>
                {sessionEnded === 'revoked'
                  ? '다른 기기 또는 관리자에 의해 로그아웃되었습니다. 다시 로그인해 주세요.'
                  : '세션이 만료되어 로그아웃되었습니다. 다시 로그인해 주세요.'}
              </p>
            </div>
          </div>
        )}
        {pending ? (
          <div className="mt-6 flex flex-col gap-4">
            <Button disabled={busy} onClick={() => void finish(false)}>
              패스키로 인증
            </Button>
            {serverError && <p role="alert">{serverError}</p>}
            <details>
              <summary>패스키를 잃어버렸나요?</summary>
              <p>
                일회용 복구 코드를 사용하면 패스키가 해제됩니다. 로그인 후 내 계정에서 다시
                등록하세요.
              </p>
              <Input
                type="password"
                autoComplete="off"
                aria-label="복구 코드"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <Button disabled={busy || !code.trim()} onClick={() => void finish(true)}>
                패스키 해제 후 로그인
              </Button>
            </details>
            <button
              disabled={busy}
              onClick={() => {
                setPending(undefined);
                setCode('');
                setServerError(null);
              }}
            >
              로그인으로 돌아가기
            </button>
          </div>
        ) : (
          <form className="mt-[var(--s-7)] flex flex-col gap-[var(--s-5)]" onSubmit={onSubmit}>
            <div className="qf-field">
              <label className="qf-field__label" htmlFor="login-email">
                Email
              </label>
              <Input
                id="login-email"
                data-testid="login-email"
                type="email"
                autoComplete="email"
                invalid={!!errors.email}
                {...register('email')}
              />
              {errors.email && <p className="qf-field__error">{errors.email.message}</p>}
            </div>
            <div className="qf-field">
              <label className="qf-field__label" htmlFor="login-password">
                Password
              </label>
              <Input
                id="login-password"
                data-testid="login-password"
                type="password"
                autoComplete="current-password"
                invalid={!!errors.password}
                {...register('password')}
              />
              {errors.password && <p className="qf-field__error">{errors.password.message}</p>}
            </div>
            {serverError && (
              // CF2 (a11y BLK-01): 로그인/재활성화 서버 에러를 라이브영역으로 노출해 SR 가 즉시 통지받게 한다.
              <p data-testid="login-error" role="alert" className="qf-field__error">
                {serverError}
              </p>
            )}
            {/* S77c (D14 / FR-PS-16): 비활성 계정 안내 + 복구 CTA. AUTH-1 (PRD D18 / C-1):
              DS .qf-notice--warn 구조로 교체해 좌측 강조선 + 아이콘으로 색 단독 의존을 피한다. */}
            {deactivated && (
              <div
                data-testid="login-deactivated-notice"
                role="alert"
                className="qf-notice qf-notice--warn"
              >
                <Icon name="alert" className="qf-notice__icon" aria-hidden />
                <div className="qf-notice__body flex flex-col gap-[var(--s-2)]">
                  <p>비활성화된 계정입니다. 30일 이내라면 계정을 복구할 수 있습니다.</p>
                  <Button
                    ref={reactivateRef}
                    data-testid="login-reactivate"
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={reactivate.isPending}
                    onClick={() => void onReactivate()}
                  >
                    {reactivate.isPending ? '복구 중…' : '계정 복구'}
                  </Button>
                </div>
              </div>
            )}
            <Button
              data-testid="login-submit"
              type="submit"
              disabled={isSubmitting}
              size="lg"
              className="w-full"
            >
              {isSubmitting ? '로그인 중…' : '로그인'}
            </Button>
          </form>
        )}
        <p className="mt-[var(--s-6)] text-[length:var(--fs-13)] text-text-muted">
          계정이 없으신가요?{' '}
          <Link to="/signup" className="font-medium text-link hover:text-link-hover">
            가입하기
          </Link>
        </p>
        {/* AUTH-3 (PRD D18 / C-7): AUTH-1 에서 페이지 부재로 보류했던 "비밀번호 찾기" 링크.
            "가입하기" 와 같은 스타일/줄로 둔다. */}
        <p className="mt-[var(--s-2)] text-[length:var(--fs-13)] text-text-muted">
          비밀번호를 잊으셨나요?{' '}
          <Link
            to="/forgot-password"
            data-testid="login-forgot-link"
            className="font-medium text-link hover:text-link-hover"
          >
            비밀번호 찾기
          </Link>
        </p>
      </section>
    </main>
  );
}
