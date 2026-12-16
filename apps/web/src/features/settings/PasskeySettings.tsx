import { useEffect, useState } from 'react';
import {
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { apiRequest } from '../../lib/api';

type Status = { enabled: boolean; available: boolean };
type Pending = { passkey: PublicKeyCredentialRequestOptionsJSON; recoveryCode: string };
function post<T>(step: string, body: unknown) {
  return apiRequest<T>('/auth/passkey/' + step, { method: 'POST', body, retryOn401: false });
}
export function PasskeySettings({ verified }: { verified: boolean }) {
  const [status, setStatus] = useState<Status>();
  const [pending, setPending] = useState<Pending>();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    apiRequest<Status>('/auth/passkey')
      .then((s) => {
        if (active) setStatus(s);
      })
      .catch(() => {
        if (active) setError('패스키 상태를 불러오지 못했습니다.');
      });
    return () => {
      active = false;
    };
  }, []);
  function clear() {
    setPassword('');
    setCode('');
    setPending(undefined);
  }
  async function submit() {
    setBusy(true);
    setError('');
    try {
      if (!pending) {
        const optionsJSON = await post<PublicKeyCredentialCreationOptionsJSON>('enroll', {
          password,
        });
        setPassword('');
        const credential = await startRegistration({ optionsJSON });
        setPending(
          await post<Pending>('register', { challenge: optionsJSON.challenge, credential }),
        );
      } else {
        const credential = await startAuthentication({ optionsJSON: pending.passkey });
        await post('activate', {
          challenge: pending.passkey.challenge,
          credential,
          recoveryCode: code.trim(),
        });
        clear();
        setStatus({ enabled: true, available: true });
      }
    } catch {
      clear();
      setError(
        '등록을 완료하지 못했습니다. 현재 비밀번호와 기기 지원 여부를 확인하고 새로고침 후 다시 시도하세요.',
      );
    } finally {
      setBusy(false);
    }
  }
  if ((!status && !error) || (status && !status.enabled && !status.available)) return null;
  return (
    <section aria-label="패스키" className="flex flex-col gap-[var(--s-3)]">
      <h2 className="font-semibold">패스키 2단계 인증</h2>
      {error && <p role="alert">{error}</p>}
      {status &&
        (status.enabled ? (
          <>
            <strong>패스키 사용 중</strong>
            <p>패스키를 잃어버린 경우 로그인할 때 일회용 복구 코드로 해제할 수 있습니다.</p>
          </>
        ) : !verified ? (
          <p>먼저 이메일 주소를 인증하세요.</p>
        ) : pending ? (
          <>
            <p>
              복구 코드를 비밀번호와 다른 안전한 곳에 저장하세요. 다시 표시되지 않습니다. 3분 안에
              코드를 입력하고 방금 만든 패스키로 인증해야 적용됩니다.
            </p>
            <code className="break-all select-all">{pending.recoveryCode}</code>
            <input
              className="qf-input"
              aria-label="저장한 복구 코드 확인"
              placeholder="저장한 복구 코드 확인"
              autoComplete="off"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <button
              className="qf-btn qf-btn--primary"
              disabled={busy || code.trim() !== pending.recoveryCode}
              onClick={() => void submit()}
            >
              패스키 확인 및 활성화
            </button>
            <button disabled={busy} onClick={clear}>
              등록 취소
            </button>
          </>
        ) : (
          <>
            <p>
              선택 사항입니다. 설정하면 일반 및 패밀리 로그인에서 비밀번호 입력 후 기기 잠금 해제나
              생체 인증을 요청합니다.
            </p>
            <input
              className="qf-input"
              type="password"
              aria-label="패스키 등록용 현재 비밀번호"
              placeholder="현재 비밀번호"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              className="qf-btn qf-btn--primary"
              disabled={busy || !password}
              onClick={() => void submit()}
            >
              패스키 등록
            </button>
          </>
        ))}
    </section>
  );
}
