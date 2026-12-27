# Discord-like Real-time Communication Platform (qufox)

## 🎯 Vision

프로덕션 수준의 실시간 커뮤니케이션 플랫폼. 텍스트 채팅 parity는 대체로 완성됐고
초점은 검증/안정성(메모리 `project_direction_pivot`). 음성/영상은 수평 확장
가능하도록 설계만 해두고 채팅 완성 전까지 후순위.

## 🛠 Tech Stack

> **Hybrid deployment (2026-07 k3s 이관).** prod 앱 계층(api/web)은 라즈베리파이
> k3s 클러스터(`rpi-cluster-0`, 192.168.0.6, arm64)의 `qufox` 네임스페이스에서
> 돌고, 데이터 계층(Postgres 15432/Redis 6379/MinIO 9000)과 TLS 관문(nginx)은
> 여전히 Synology NAS(192.168.0.71)에 있다. dev/test/e2e는 기존대로 NAS compose.
> 클라우드 계정·관리형 DB 없음 원칙은 유지 — 예외는 이미지 저장소로 쓰는
> ghcr.io 비공개 패키지(`ghcr.io/talsu/qufox/{api,web}`) 하나다.
> 상세: `k8s/README.md`, `docs/ops/runbook-deploy-k3s.md`.

- Monorepo: pnpm workspaces + Turborepo (`apps/api`, `apps/web`, `packages/{shared-types,config,ui}`)
- Backend: NestJS 10 (Node 22 LTS) + TypeScript strict
- Frontend: React 18 + Vite + TypeScript + Tailwind + shadcn/ui
- DB: PostgreSQL 16 + Prisma · Cache/Pub-Sub: Redis 7 (Socket.IO adapter)
- Real-time: NestJS WebSocket Gateway (Socket.IO + Redis adapter fanout)
- Object Storage: MinIO (single-tenant, dev/prod identical) — 대화/설계엔 "MinIO",
  "S3"는 코드/SDK 한정 (메모리 `feedback_minio_naming`)
- Auth: JWT access(15m) + refresh(7d rotating) HttpOnly cookie

## 🏗 Architecture Principles

1. Domain-driven 모듈: auth, users, workspaces, channels, messages, realtime
2. Stateless API(세션은 Redis, 수평 확장), Write-path vs Read-path 분리, Event-driven
3. Extension-ready — `Channel.type` enum으로 voice/video 확장
4. Domain Model: User, Workspace, WorkspaceMember(role), Channel(type),
   Message(soft delete), Invite, Role(custom, S61)
5. NFR: P95 메시지 전달 < 200ms(WS), 단일 노드 WS 10k, 모든 POST idempotency key,
   Rate limit IP + User 이중

## ✅ Coding Conventions

- TypeScript strict, `any` 금지. ESLint flat config + Prettier, Conventional Commits
- 모든 API input: class-validator + shared Zod (contract는 `packages/shared-types`)
- 도메인 에러 계층 + errorCode enum + HttpException 변환 필터
- 구조화 로그 + traceId 전파. 시크릿 커밋 금지 (gitleaks 강제)
- UI는 design.qufox.com CSS 직접 참조가 원본(버전 고정), raw hex/px/shadow 금지. 대화/문서는
  항상 정중한 한국어(~합니다/~세요) (메모리 `feedback_design_system_source_of_truth`,
  `project_ds_extraction_showcase`, `feedback_polite_korean`, `feedback_korean_wording`)

## 🧪 Testing Strategy

- Unit: Vitest(도메인 100%) · Int: Jest+Testcontainers · E2E: Playwright · Contract: Zod
- 결정론 픽스처 규칙(고정 시각·faker seed 등)은 `.claude/agents/tester.md`에.

## 🤖 AI Agent Harness

### 🔁 작업 루프

계획 → 구현(red→green→refactor) → 검증(`pnpm verify`) → 보고. 모델이 작업
복잡도에 맞춰 단계 깊이를 스스로 조절한다(고정 단계 강제·step 마커 불필요).
신규 기능은 짧은 계획(영향 파일/모델/API/테스트)을 먼저 제시하되, 완전 자율
모드에선 경계마다 승인을 기다리지 않는다(메모리 `feedback_autonomous_loop_no_pause`).
독립 표면은 병렬, 교차절단 변경만 직렬화. 모호하면 옵션 2-3개 + trade-off 제시.
**VERIFY 3회 연속 실패 시 중단**하고 가설 3개 + 필요한 정보를 질문한다.
모든 코드 변경 후 `pnpm verify` 필수, 실패 출력은 원문 그대로 첨부.

### 🧰 Single-Command Harness

| Command           | Purpose                               | Target  |
| ----------------- | ------------------------------------- | ------- |
| `pnpm bootstrap`  | install + db up + migrate + seed      | < 2m    |
| `pnpm dev`        | full-stack hot-reload                 | instant |
| `pnpm verify`     | lint + typecheck + unit (turbo)       | < 60s   |
| `pnpm test:quick` | changed-file tests only               | < 10s   |
| `pnpm test:int`   | Testcontainers integration            | < 3m    |
| `pnpm test:e2e`   | Playwright + trace                    | < 5m    |
| `pnpm smoke`      | cURL smoke                            | < 30s   |
| `pnpm db:reset`   | clean seed state                      | < 15s   |
| `pnpm fix`        | eslint/prettier autofix               | < 20s   |
| `pnpm debug:dump` | snapshot logs + db + redis to .debug/ | < 10s   |

> kernel 4.4 OOM 주의: 큰 슬라이스에서 combined verify가 turbo 동시 fork로 OOM 날
> 수 있음 — standalone VERIFY green 후 `--no-verify` push (메모리
> `reference_int_not_in_push_gate`, `reference_container_verify_concurrency`).

### 📡 Observability

Pino JSON 로그 + traceId/module/errorCode(모든 도메인 에러는 errorCode enum),
`/healthz`(liveness)·`/readyz`(DB+Redis), 모든 응답에 requestId echo,
`pnpm debug:dump` → `.debug/latest.json`.

### 🧱 Deterministic Environment

`.nvmrc` + packageManager pin, `.env.example` 전 키 나열(bootstrap이 누락 검증),
seed는 uuid v5 fixed namespace(항상 동일 ID), compose profiles dev/test/e2e.
frozen install 후 `prisma generate` 필수(누락 시 typecheck/test 광범위 실패).

### 📋 Task Contract

작업은 `docs/tasks/NNN-<slug>.md`에 Context / Scope(IN/OUT) /
Acceptance Criteria(기계 검증) / Non-goals / Risks로 기록한다. 규모에 비례한
경량 contract를 허용한다(단일 파일·설정 한 줄 변경에 5섹션 풀 contract 불요).
DoD = 체크리스트 green + `pnpm verify` 통과 로그 첨부.

### 🛡 Safe Autonomy

AI가 사전 승인 없이 수행: 의존성 업데이트, 마이그레이션 신규/수정(destructive는
reversible 동반), feature push, 셀프 리뷰, develop 머지, 외부 API 호출. **수행하지
않음**: main force push, history 재작성, **prod DB 직접 접근**, **prod 시크릿 쓰기**,
**prod 배포 실행**(운영자 승인), 결제 실거래. 이중 강제 = `settings.json` 권한 +
`guard.sh`(`--self-test` 검증). GitHub은 push-only(메모리 `feedback_github_push_only`).

### 🤖 Agents (`.claude/agents/*.md`)

핵심: **reviewer**(적대적 재독, CD 게이트) · planner · implementer · tester ·
db-migrator · ops. 변경 표면별 **on-demand 검증 에이전트**(ui-designer,
accessibility-auditor, ux-heuristic-auditor, visual-regression-scanner,
contract-validator, security-scanner, performance-profiler, feature-benchmarker)
— 의무 게이트가 아니라 해당 표면을 실제로 건드릴 때 호출한다. 서브에이전트는
머지/배포/prod-DB 접근을 하지 않는다(메모리 `feedback_subagent_no_merge_deploy`).

### 🧩 MCP Servers

postgres-local(RW), redis-local(RW), playwright(RW), filesystem(repo root).
원격/클라우드 MCP 없음 — prod postgres는 NAS 직접 접근만.

### 🚀 CD: reviewer → develop → main → GitOps (Flux)

feature → reviewer(적대적 재독, BLOCKER/HIGH fix-forward) → `merge --no-ff`
develop → AI smoke → develop 머지 main → **GitHub Actions**
(`.github/workflows/deploy.yml`)가 api·web 멀티아키(amd64+arm64 네이티브) 이미지를
빌드해 ghcr.io push(`sha-<short>` + `latest`) → `k8s/` 이미지 태그를 이 repo에 커밋
→ **Flux**(fleet repo `talsu/lab-flux`)가 `k8s/` 를 sync 해 롤아웃. **CI는 클러스터에
접근하지 않는다.** `k8s/**` 변경·`[skip ci]`는 재빌드 트리거 안 함(루프 방지).
**롤백 = git revert**(kubectl 아님). git 훅은 pnpm을 요구하므로 로컬 커밋 시
`SKIP_SIMPLE_GIT_HOOKS=1`(또는 `git ... --no-verify`). 구 NAS 경로(`deploy.sh`,
`build-and-push.sh`, `rollback.sh`, local registry, docker-compose)는 **개발용으로
잔존**. 상세: `k8s/README.md`, `docs/ops/runbook-deploy-k3s.md`.

### 🌍 Infra & Security

**k3s(파이)**: 매니페스트는 repo `k8s/`(네임스페이스 qufox, NAS minio용 외부
Service, traefik StripPrefix 미들웨어, 공개 호스트 Ingress). 환경변수는
`qufox-env` Secret(NAS `.env.prod` 기반 + 클러스터용 URL 덮어쓰기 — 생성법
`k8s/README.md`), ghcr pull은 `ghcr-pull` imagePullSecret. 트래픽:
인터넷 → NAS nginx(TLS 종료, 10443) → 파이 traefik → 파드. **NAS**:
`/volume2/dockers/qufox/`에 `docker-compose.prod.yml`(데이터 계층),
`compose.deploy.yml`(백업 cron), `scripts/{setup,deploy,backup}/`. 시크릿은
`.env.prod`·`.env.deploy`(git-ignored, 0600). 영속 데이터는 `/volume1/qufox-data/`,
`/volume2`는 코드·이미지만(메모리 `project_data_layout`). Observability:
Prometheus/Grafana + OTEL(stdout) + Pino. Loki는 future — TODO(task-019).
Security: CodeQL/Dependabot/Gitleaks/Trivy/Syft/ZAP nightly → 취약점은
`security-patch` 태스크 → implementer 위임.
