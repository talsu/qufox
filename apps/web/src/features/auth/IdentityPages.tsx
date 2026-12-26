import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { SignupRequestSchema } from '@qufox/shared-types';
import { Button, Icon, Input } from '../../design-system/primitives';
import { BrandMark } from '../../design-system/brand/BrandMark';
import { apiRequest } from '../../lib/api';
import { consumeSessionEndedReason, type SessionEndReason } from '../../lib/sessionEndNotice';
import { accountUrl, signInUrl } from './identity';
import { APP_HOME } from '../../lib/appHome';

function Card({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <main className="flex min-h-full items-center justify-center bg-background p-[var(--s-6)]">
      <section
        className="w-full max-w-md p-[var(--s-9)] [overflow-wrap:anywhere] [word-break:keep-all]"
        style={{
          background: 'var(--bg-elevated)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--r-xl)',
          boxShadow: 'var(--elev-2)',
        }}
      >
        <div className="mb-[var(--s-7)] flex flex-col items-center text-center">
          {/* `?home`: 로그인 표시가 남은 브라우저를 홈페이지가 /app 으로 되돌리지 않게 한다. */}
          <a
            href="/?home"
            aria-label="Qufox 홈"
            data-testid="login-home"
            className="mb-[var(--s-5)]"
          >
            <BrandMark variant="symbol" size={56} decorative />
          </a>
          <h1 className="text-[length:var(--fs-24)] font-semibold tracking-[var(--tracking-tight)] text-text-strong">
            {title}
          </h1>
          <p className="mt-[var(--s-2)] text-[length:var(--fs-13)] text-text-muted">{note}</p>
        </div>
        {children}
      </section>
    </main>
  );
}

function Notice({ kind, children }: { kind: 'info' | 'warn'; children: ReactNode }): JSX.Element {
  return (
    <div
      role={kind === 'warn' ? 'alert' : 'status'}
      data-testid="login-notice"
      className={`qf-notice qf-notice--${kind} mb-[var(--s-5)]`}
    >
      <Icon name={kind === 'warn' ? 'alert' : 'info'} className="qf-notice__icon" aria-hidden />
      <div className="qf-notice__body">{children}</div>
    </div>
  );
}

const problems: Record<string, string> = {
  failed: '로그인을 마치지 못했습니다. 다시 시도해 주세요.',
  cancelled: '로그인을 취소했습니다.',
  deactivated: '비활성화된 계정입니다. 30일 이내라면 복구할 수 있습니다.',
  email_conflict: '이 이메일을 쓰는 다른 계정이 이미 있습니다. 관리자에게 문의해 주세요.',
};

export function IdentityLogin(): JSX.Element {
  const location = useLocation();
  const query = new URLSearchParams(location.search);
  const previous = (location.state as { from?: { pathname?: string; search?: string } } | null)
    ?.from;
  const from =
    query.get('from') ??
    (previous?.pathname ? previous.pathname + (previous.search ?? '') : undefined) ??
    APP_HOME;
  const problem = query.get('error') ?? '';
  const deactivated = problem === 'deactivated';
  const [ended] = useState<SessionEndReason | null>(() => consumeSessionEndedReason());

  return (
    <Card title="Qufox에 로그인" note="Qufox 계정 하나로 모든 서비스를 이용할 수 있습니다.">
      {problem ? (
        <Notice kind="warn">{problems[problem] ?? problems.failed}</Notice>
      ) : ended ? (
        <Notice kind="info">
          {ended === 'revoked'
            ? '다른 기기 또는 관리자에 의해 로그아웃되었습니다. 다시 로그인해 주세요.'
            : '세션이 만료되었습니다. 다시 로그인해 주세요.'}
        </Notice>
      ) : null}
      <div className="flex flex-col gap-[var(--s-3)]">
        <a
          data-testid="identity-login"
          className="qf-btn qf-btn--primary qf-btn--lg w-full"
          href={signInUrl(from, { restore: deactivated })}
        >
          {deactivated ? '계정 복구하고 로그인' : 'Qufox 계정으로 로그인'}
        </a>
        <a
          data-testid="identity-switch"
          className="qf-btn qf-btn--ghost w-full max-md:min-h-[var(--m-touch)]"
          href={signInUrl(from, { fresh: true })}
        >
          다른 계정으로 로그인
        </a>
      </div>
      <p className="mt-[var(--s-6)] text-center text-[length:var(--fs-13)] text-text-muted">
        <a className="font-medium text-link hover:text-link-hover" href={accountUrl()}>
          계정 만들기 · 비밀번호 찾기
        </a>
      </p>
    </Card>
  );
}

/** 처음 온 Qufox 계정은 여기서 사용자 이름을 정한다. 로그인 전이면 로그인 화면을 보여준다. */
export function IdentitySignup(): JSX.Element | null {
  const location = useLocation();
  const [email, setEmail] = useState<string | null>();
  const [username, setUsername] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<{ email: string | null }>('/auth/identity/pending', { retryOn401: false })
      .then((r) => active && setEmail(r.email))
      .catch(() => active && setEmail(null));
    return () => {
      active = false;
    };
  }, []);

  if (email === undefined) return null;
  if (email === null) return <IdentityLogin />;

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const name = username.trim();
    if (!SignupRequestSchema.shape.username.safeParse(name).success) {
      setError('영문, 숫자, 밑줄(_), 점(.), 하이픈(-)으로 2~32자를 입력해 주세요.');
      return;
    }
    setBusy(true);
    setError(null);
    const from = new URLSearchParams(location.search).get('from') ?? APP_HOME;
    const inviteCode = /^\/invite\/([^/?#]+)/.exec(from)?.[1];
    try {
      const done = await apiRequest<{ from: string }>('/auth/identity/complete', {
        method: 'POST',
        body: { username: name, ...(inviteCode ? { inviteCode } : {}) },
        retryOn401: false,
      });
      // 전체 이동으로 새 세션을 읽는다. 주소는 서버가 이 사이트 안으로 제한한 값이다.
      window.location.assign(done.from);
    } catch (e) {
      const code = (e as { errorCode?: string }).errorCode;
      setError(
        code === 'AUTH_USERNAME_TAKEN'
          ? '이미 사용 중인 이름입니다.'
          : code === 'BETA_INVITE_REQUIRED'
            ? '초대 링크로 들어와야 가입할 수 있습니다.'
            : '가입을 마치지 못했습니다. 다시 로그인해 주세요.',
      );
      setBusy(false);
    }
  };

  return (
    <Card title="사용자 이름을 정해 주세요" note={`${email} 계정으로 Qufox를 시작합니다.`}>
      <form className="flex flex-col gap-[var(--s-5)]" onSubmit={(e) => void submit(e)}>
        <div className="qf-field">
          <label className="qf-field__label" htmlFor="identity-username">
            사용자 이름
          </label>
          <Input
            id="identity-username"
            data-testid="identity-username"
            autoComplete="username"
            maxLength={32}
            value={username}
            invalid={!!error}
            aria-describedby={error ? 'identity-username-error' : undefined}
            onChange={(e) => setUsername(e.target.value)}
          />
          {error && (
            <p id="identity-username-error" role="alert" className="qf-field__error">
              {error}
            </p>
          )}
        </div>
        <Button data-testid="identity-complete" type="submit" size="lg" disabled={busy}>
          {busy ? '만드는 중…' : '시작하기'}
        </Button>
      </form>
    </Card>
  );
}
