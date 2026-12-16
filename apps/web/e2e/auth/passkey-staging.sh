#!/bin/bash
# From the checkout: REDIS_SERVER=/path/to/redis-server bash apps/web/e2e/auth/passkey-staging.sh
set -euo pipefail
cd "$(dirname "$0")/../../../.."
root=$PWD
umask 077
run=$(mktemp -d "$root/.mfa.XXXXXX")
export LC_ALL=C TMPDIR="$run" HOME="$run" XDG_CACHE_HOME="$run/cache"
cleanup() {
  if [[ -n ${pid:-} ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" || true; fi
  if [[ -f "$run/pg/postmaster.pid" ]]; then pg_ctl -D "$run/pg" -m immediate -w stop; fi
  rm -rf -- "$run"
}
trap cleanup EXIT
initdb -D "$run/pg" -U fixture -A trust --no-locale -E UTF8 >/dev/null
pg_ctl -D "$run/pg" -l "$run/pg.log" -o "-h '' -k $run -F" -w start || { tail "$run/pg.log"; exit 1; }
"${REDIS_SERVER:-redis-server}" --port 0 --unixsocket "$run/redis.sock" --unixsocketperm 700 --dir "$run" --save '' --appendonly no >"$run/redis.log" &
pid=$!
openssl req -newkey rsa:2048 -nodes -x509 -days 1 -subj /CN=example.test -keyout "$run/key" -out "$run/cert" 2>"$run/openssl.log"
export DATABASE_URL="postgresql://fixture@localhost/postgres?host=$run" CHECKPOINT_DISABLE=1 PRISMA_HIDE_UPDATE_MESSAGE=1
cd apps/api
node_modules/.bin/prisma migrate deploy >"$run/migrations.log" || { tail -12 "$run/migrations.log"; exit 1; }
tail -3 "$run/migrations.log"
cd ../web
env -i PATH="$PATH" HOME="$run" TMPDIR="$run" NODE_ENV=test MFA_DIR="$run" node e2e/auth/passkey-staging.mjs
