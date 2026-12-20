# 079 — Hermes 전용 OIDC 클라이언트를 소유자에게만 허용합니다

## 배경과 범위

Qufox SSO에서 `hermes-lab-web`, `hermes-lab-desktop`, `hermes-owner-web`, `hermes-owner-desktop` 네 ID만 보호합니다. 관리 권한, 이메일, `openAccess`, `OAuthClientAccess` 행으로 예외를 부여하지 않습니다. `hermes-webapp`을 포함한 다른 클라이언트의 기존 ACL은 유지합니다.

## 설정 계약

- Qufox API의 `SSO_HERMES_OWNER_SUB`에 활성 사용자 한 명의 `User.id`(OIDC `sub`, 소문자 UUID)를 지정합니다. 공백·목록·이메일·누락은 거부합니다. 예시 환경 파일은 비워 둡니다.
- `OAuthClient`는 `enabled=true`, `clientSecretEnc=null`, `redirectUris`는 정규 URL 문자열 한 개로 구성한 배열이어야 합니다. 실험용 웹 예시는 `https://rp.example.test/callback`, 데스크톱 예시는 `http://127.0.0.1:32891/callback`입니다. 실제 RP가 보내는 값으로 등록하세요. 실험용은 HTTPS 또는 데스크톱의 고정 포트 IPv4 루프백 HTTP만 허용합니다. 와일드카드·fragment·사용자 정보는 허용하지 않습니다.
- 운영용은 `openAccess=false`로 등록하세요. `hermes-owner-web`은 `https://hermes.qufox.com/auth/callback`, `hermes-owner-desktop`은 `https://hermes-desktop.qufox.com/auth/callback`만 허용합니다. 서로 바꾼 주소, 추가 경로·쿼리, 루프백 또는 복수 URI를 등록하면 거부합니다.
- 네 ID는 `metadata` 재정의를 무시하며, 공개 클라이언트(`none`), `code`, PKCE S256, `authorization_code`/`refresh_token`, 범위 `openid profile email offline_access`를 사용합니다. 인가 및 교환 시 `redirect_uri`를 명시하세요. 갱신 토큰은 `offline_access`와 `prompt=consent`로 요청합니다.

## 검증 기준

`pnpm --dir apps/api exec vitest run src/oidc`와 `pnpm verify`로 확인합니다. 실제 provider와 메모리 저장소에서 기존 세션·코드 교환·갱신 시 소유자 변경, 등록 비활성화, URI 불일치, PKCE 및 implicit 거부를 검증합니다.

## 제외 사항과 위험

등록·마이그레이션·배포를 수행하지 않습니다. 새 등록이나 환경 설정 변경은 모든 인스턴스에 재기동이 필요합니다. DB의 URI가 부팅 시 값과 달라지면 재기동 전까지 발급을 거부합니다. 기존 발급 JWT와 RP 자체 세션을 즉시 회수하지 않으므로 전환 시 별도 만료·폐기 절차가 필요합니다. 실제 Electron 앱, 배포 환경의 callback과 쿠키 정책은 별도 검증합니다.

## 소유자 로그인 유지

- 순정 Hermes의 공식 `dashboard.oauth.self_hosted.scopes` 또는 `HERMES_DASHBOARD_OIDC_SCOPES`에 `openid profile email offline_access`를 지정합니다. 실험용 웹 및 Desktop 클라이언트의 IdP 등록 URI는 각각 `https://hermes-lab.qufox.com/auth/callback`, `https://hermes-desktop-lab.qufox.com/auth/callback`입니다. Desktop 앱으로의 로컬 반환은 Hermes가 따로 처리합니다.
- 네 전용 클라이언트의 GET `/auth`에서만 code + offline_access이며 prompt가 없을 때 Qufox에서 consent를 요구합니다. 명시된 none 등은 덮어쓰지 않습니다. 신규 오프라인 로그인마다 사용자가 명시적으로 허용해야 합니다. 취소하면 로그인 자체를 취소하며 코드는 발급하지 않습니다. 동의 POST는 출처, interaction 쿠키, UID, scope, 현재 소유자 권한을 검증합니다. 기본 온라인 로그인은 갱신 토큰 없이 가능합니다.
- 별도 Grant와 최초 발급 시각에 고정한 갱신 토큰 상한은 30일입니다. ID 및 access 토큰은 900초이며 Qufox 세션과 다른 RP의 TTL은 변경하지 않습니다. 라이브러리의 공개 클라이언트 회전·재사용 감지와 `/token/revocation`을 사용합니다. 폐기는 이후 갱신을 막으며 기존 JWT나 열린 WebSocket을 바로 닫는 기능은 아닙니다. 기기 목록, 전체 강제 로그아웃, 신뢰 기기 연장은 포함하지 않습니다.
- 운영 전 전용 등록·고정 callback·사용자 동의 화면·기존 세션 처리·모든 인스턴스 정책 일치를 확인합니다. 장애 시 해당 전용 RP를 비활성화하고 기존 경로를 유지합니다. 일반 ACL로 폴백하지 않습니다.
