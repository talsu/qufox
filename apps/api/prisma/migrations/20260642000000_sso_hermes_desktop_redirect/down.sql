-- Hermes 데스크톱 백엔드 콜백 제거 — 웹 콜백만 남긴다.

UPDATE "OAuthClient"
   SET "redirectUris" = "redirectUris" - 'https://hermes-desktop.qufox.com/auth/callback',
       "updatedAt" = CURRENT_TIMESTAMP
 WHERE "clientId" = 'hermes-webapp';
