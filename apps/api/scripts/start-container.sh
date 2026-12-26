#!/bin/sh
set -eu

if [ "${RUN_MIGRATIONS_ON_STARTUP:-true}" != "false" ] && { [ -n "${DATABASE_URL:-}" ] || [ -n "${DATABASE_URL_UNPOOLED:-}" ]; }; then
  node /app/apps/api/dist/db/migrate.js
fi

if [ "${YTMUSIC_INNERTUBE_ENABLED:-true}" != "false" ] && [ -f "/app/apps/api/dist/services/warmPlayerCache.js" ]; then
  node /app/apps/api/dist/services/warmPlayerCache.js || true
fi

if [ "${ENABLE_EMBEDDED_POT_PROVIDER:-true}" != "false" ] && [ -f "/opt/bgutil-pot-provider/build/main.js" ]; then
  PORT="${POT_PROVIDER_PORT:-4416}" node /opt/bgutil-pot-provider/build/main.js >/tmp/pot-provider.log 2>&1 &
  if [ -z "${YTDLP_POT_PROVIDER_URL:-}" ]; then
    export YTDLP_POT_PROVIDER_URL="http://127.0.0.1:${POT_PROVIDER_PORT:-4416}"
  fi
fi

exec node /app/apps/api/dist/index.js
