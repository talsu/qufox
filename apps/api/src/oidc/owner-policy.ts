import type { OAuthClient } from '@prisma/client';

const productionCallbacks = new Map([
  ['hermes-owner-web', 'https://hermes.qufox.com/auth/callback'],
  ['hermes-owner-desktop', 'https://hermes-desktop.qufox.com/auth/callback'],
]);

// 보호 대상은 설정 누락 시에도 일반 ACL로 돌아가지 않도록 고정합니다.
export function isOwnerClient(id: string): boolean {
  return id === 'hermes-lab-web' || id === 'hermes-lab-desktop' || productionCallbacks.has(id);
}

export function isOwner(sub: string): boolean {
  return (
    typeof sub === 'string' &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(sub) &&
    sub === process.env.SSO_HERMES_OWNER_SUB
  );
}

// web 타입으로 등록해 native 앱의 가변 loopback 포트 일치를 사용하지 않습니다.
export function ownerCallback(row: OAuthClient): string | undefined {
  const uris = row.redirectUris;
  if (!row.enabled || row.clientSecretEnc !== null || !Array.isArray(uris) || uris.length !== 1)
    return undefined;
  const [uri] = uris;
  const pinned = productionCallbacks.get(row.clientId);
  if (pinned !== undefined) return uri === pinned ? pinned : undefined;
  if (typeof uri !== 'string' || /[*#\s]/.test(uri) || !URL.canParse(uri)) return undefined;
  const url = new URL(uri);
  if (url.href !== uri || url.username || url.password) return undefined;
  if (url.protocol === 'https:') return uri;
  if (
    row.clientId === 'hermes-lab-desktop' &&
    url.protocol === 'http:' &&
    url.hostname === '127.0.0.1' &&
    url.port &&
    url.port !== '0'
  )
    return uri;
  return undefined;
}
// 순정 Hermes는 별도 prompt 없이 GET으로 offline_access를 요청합니다.
// 다른 클라이언트, 명시된 prompt(특히 none), 중복 파라미터는 재작성하지 않습니다.
export function ownerAuthorizationUrl(url: string): string {
  if (!url.startsWith('/auth?')) return url;
  const query = new URLSearchParams(url.slice('/auth?'.length));
  if (
    query.getAll('client_id').length !== 1 ||
    !isOwnerClient(query.get('client_id') ?? '') ||
    query.has('prompt') ||
    query.getAll('scope').length !== 1 ||
    query.getAll('response_type').length !== 1 ||
    query.get('response_type') !== 'code' ||
    !query.get('scope')?.split(' ').includes('offline_access')
  )
    return url;
  return url + '&prompt=consent';
}

export function ownerOffline(id: string, scope: unknown): boolean {
  return (
    isOwnerClient(id) && typeof scope === 'string' && scope.split(' ').includes('offline_access')
  );
}

export const OWNER_TTL = 30 * 24 * 60 * 60;
