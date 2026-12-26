import { useEffect } from 'react';
import { useAuth } from './AuthProvider';

const KEY = 'qufox:signed-in';

/**
 * 이 브라우저에서 메신저에 로그인해 있다는 표시만 남긴다. 공개 홈페이지(`/`)가 이 값을 보고
 * 로그인한 사람을 `/app`으로 보낸다.
 * 권한 판단에는 쓰지 않는다. 실제 로그인 여부는 늘 서버가 확인한다.
 */
export function useSignedInHint(): void {
  const { status } = useAuth();
  useEffect(() => {
    if (status === 'loading') return;
    try {
      if (status === 'authenticated') window.localStorage.setItem(KEY, '1');
      else window.localStorage.removeItem(KEY);
    } catch {
      /* 저장소를 쓸 수 없으면 첫 페이지의 로그인 버튼으로 들어간다. */
    }
  }, [status]);
}
