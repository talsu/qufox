-- hermes-webapp ID 토큰 수명 롤백 — metadata 에서 키만 지운다(기본 15분으로 복귀).

UPDATE "OAuthClient"
   SET "metadata" = "metadata" - 'idTokenTtlSeconds',
       "updatedAt" = CURRENT_TIMESTAMP
 WHERE "clientId" = 'hermes-webapp';
