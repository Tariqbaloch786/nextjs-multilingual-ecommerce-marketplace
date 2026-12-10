#!/bin/sh
# Container entrypoint of the app image (see Dockerfile):
#   1. AUTH_SECRET: use the variable when it is set; otherwise generate a random secret once and
#      keep it in /app/data (a volume), so sessions survive restarts. Set AUTH_SECRET explicitly
#      when several containers serve the same site.
#   2. Apply pending Prisma migrations (`prisma migrate deploy`), retrying while the database
#      is still starting. SKIP_MIGRATIONS=1 skips this step.
#   3. Start the server (CMD, `node server.js`).
set -eu

log() { echo "[entrypoint] $*"; }

if [ -z "${DATABASE_URL:-}" ]; then
  log "DATABASE_URL is not set" >&2
  exit 1
fi

if [ -z "${AUTH_SECRET:-}" ]; then
  secret_file="${AUTH_SECRET_FILE:-/app/data/auth-secret}"
  if [ ! -s "$secret_file" ]; then
    mkdir -p "$(dirname "$secret_file")"
    (umask 077 && node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))" > "$secret_file")
    log "AUTH_SECRET is not set: generated one in $secret_file"
  fi
  AUTH_SECRET="$(cat "$secret_file")"
  export AUTH_SECRET
fi

if [ "${SKIP_MIGRATIONS:-0}" != "1" ]; then
  if [ -d /app/prisma/migrations ] && [ -n "$(ls -A /app/prisma/migrations 2>/dev/null)" ]; then
    attempts="${MIGRATE_MAX_ATTEMPTS:-20}"
    n=1
    until prisma migrate deploy --schema /app/prisma/schema.prisma; do
      if [ "$n" -ge "$attempts" ]; then
        log "prisma migrate deploy failed $n times; giving up" >&2
        exit 1
      fi
      log "prisma migrate deploy failed (attempt $n of $attempts); retrying in 3 s"
      n=$((n + 1))
      sleep 3
    done
  else
    log "no migrations in /app/prisma/migrations; skipping prisma migrate deploy" >&2
  fi
fi

exec "$@"
