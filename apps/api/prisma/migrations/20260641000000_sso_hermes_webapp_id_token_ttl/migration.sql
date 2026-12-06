-- hermes-webapp SSO client 의 ID 토큰 수명을 1년으로(2026-12-06 운영자 지시).
--
-- 스키마 변경 없음. OAuthClient.metadata(JSONB)에 "idTokenTtlSeconds": 31536000 을 더한다.
-- Hermes Webapp 의 소유자 경계는 refresh 없이 ID 토큰 만료로 세션과 WebSocket 을 끊으므로,
-- 기본 15분이면 15분마다 다시 로그인해야 했다. 다른 client 와 access token 수명은 그대로다.
-- client 메타는 api 부팅 때 읽으므로 배포(재시작) 후 적용된다. hermes-webapp 행이 없는
-- 환경(dev/test)에서는 0행 갱신(no-op). 멱등. down.sql 이 키를 지운다.

UPDATE "OAuthClient"
   SET "metadata" = COALESCE("metadata", '{}'::jsonb) || '{"idTokenTtlSeconds": 31536000}'::jsonb,
       "updatedAt" = CURRENT_TIMESTAMP
 WHERE "clientId" = 'hermes-webapp';
