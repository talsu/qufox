# Native integration tests on macOS

Use a case-sensitive checkout, repository-pinned Node/pnpm, Python 3, `lsof`, PostgreSQL 16 and Valkey. With Homebrew, prepend `$(brew --prefix postgresql@16)/bin` to `PATH`. Install dependencies, generate the Prisma client and build shared types before running tests.

From the repository root:

```sh
pnpm --dir apps/api test:int test/int/auth/auth.int.spec.ts
pnpm --dir apps/api test:int
```

On macOS, the dispatcher selects `run.py`. Only the native Vitest configuration replaces the Testcontainers lifecycle with real PostgreSQL and Valkey processes. Each fixture receives a private temporary data directory and an ephemeral loopback port. The runner uses UTC to match the Linux test images, removes inherited service settings, and does not start a VM. Do not point the test suite at an existing database. Recheck process ownership before manually cleaning any directory reported after an interrupted run.

On Linux, `test:int` keeps the original Testcontainers command (PostgreSQL 16, Redis 7). Native results are not proof of container image or Redis version compatibility. `test:int:native` explicitly requests the native runner. Browser tests are separate; `pnpm test:e2e` on macOS expects the local test stack and Playwright Chromium, not a production URL.
