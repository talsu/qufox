-- hermes-webapp SSO client 에 Hermes 데스크톱 백엔드 콜백을 추가(2026-12-06 운영자 지시).
--
-- 스키마 변경 없음. 같은 Hermes 파드의 dashboard(9119)를 hermes-desktop.qufox.com 으로 열어
-- 데스크톱 앱이 원격 게이트웨이로 접속한다. 로그인은 같은 소유자 고정(issuer+subject)을
-- 쓰므로 client 는 그대로 두고 redirect URI 만 하나 더한다. client 메타는 api 부팅 때
-- 읽으므로 배포(재시작) 후 적용된다. 행이 없으면 0행(no-op). 이미 있으면 그대로(멱등).

UPDATE "OAuthClient"
   SET "redirectUris" = "redirectUris" || '["https://hermes-desktop.qufox.com/auth/callback"]'::jsonb,
       "updatedAt" = CURRENT_TIMESTAMP
 WHERE "clientId" = 'hermes-webapp'
   AND NOT ("redirectUris" @> '["https://hermes-desktop.qufox.com/auth/callback"]'::jsonb);
