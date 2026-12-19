#!/usr/bin/env bash
set -euo pipefail
if [[ $(uname -s) == Darwin ]]; then
  exec python3 test/native/run.py "$@"
fi
# Linux CI uses real Redis 7 and PostgreSQL 16 images via Testcontainers.
exec vitest run --config vitest.int.config.ts "$@"
