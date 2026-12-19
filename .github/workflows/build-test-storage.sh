#!/usr/bin/env bash
# Docker Hub removed minio/minio and minio/mc. Build the exact Compose
# releases from the upstream Go modules (verified by Go's checksum database).
# Local tags only: neither binary nor the test credentials go to a registry.
set -euo pipefail
export GOBIN
GOBIN=$(mktemp -d "${RUNNER_TEMP}/storage.XXXXXXXX")
export CGO_ENABLED=0
go install github.com/minio/minio@v0.0.0-20240913202602-5bf41aff1702
go install github.com/minio/mc@v0.0.0-20240916174314-11ebe952ea30

docker build -t minio/minio:RELEASE.2024-09-13T20-26-02Z -f - "$GOBIN" <<'DOCKERFILE'
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
COPY minio /usr/local/bin/minio
ENTRYPOINT ["minio"]
DOCKERFILE

docker build -t minio/mc:RELEASE.2024-09-16T17-43-14Z -f - "$GOBIN" <<'DOCKERFILE'
FROM debian:bookworm-slim
COPY mc /usr/local/bin/mc
ENTRYPOINT ["mc"]
DOCKERFILE
