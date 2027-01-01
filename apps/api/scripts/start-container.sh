#!/bin/sh
set -eu

if [ "${RUN_MIGRATIONS_ON_STARTUP:-true}" != "false" ] && { [ -n "${DATABASE_URL:-}" ] || [ -n "${DATABASE_URL_UNPOOLED:-}" ]; }; then
  node /app/apps/api/dist/db/migrate.js
fi

if { [ -n "${WIREPROXY_CONF_BASE64:-}" ] || [ -n "${WIREPROXY_CONF_FILE:-}" ]; } && command -v wireproxy >/dev/null 2>&1; then
  WIREPROXY_PORT="${WIREPROXY_HTTP_PORT:-25345}"
  RAW_CONF="/tmp/wireproxy-raw.conf"
  WP_CONF="/tmp/wireproxy.conf"
  WP_PREPARED=false

  if [ -n "${WIREPROXY_CONF_FILE:-}" ] && [ -f "${WIREPROXY_CONF_FILE}" ]; then
    tr -d '\r' < "${WIREPROXY_CONF_FILE}" > "${RAW_CONF}"
    WP_PREPARED=true
  elif [ -n "${WIREPROXY_CONF_BASE64:-}" ]; then
    if printf '%s' "${WIREPROXY_CONF_BASE64}" | tr -d ' \t\r\n' | base64 -d > "${RAW_CONF}" 2>/dev/null; then
      tr -d '\r' < "${RAW_CONF}" > "${RAW_CONF}.clean" && mv "${RAW_CONF}.clean" "${RAW_CONF}"
      WP_PREPARED=true
    else
      echo "[wireproxy] failed to decode WIREPROXY_CONF_BASE64 (non-fatal)"
    fi
  fi

  if [ "${WP_PREPARED}" = "true" ]; then
    chmod 600 "${RAW_CONF}"
    if grep -qi '^[[:space:]]*\[http\]' "${RAW_CONF}"; then
      cp "${RAW_CONF}" "${WP_CONF}"
      PARSED_BIND="$(node -e '
        const fs = require("fs");
        const txt = fs.readFileSync(process.argv[1], "utf8");
        const m = txt.match(/\[http\][\s\S]*?BindAddress\s*=\s*([^\r\n#]+)/i);
        if (m) process.stdout.write(m[1].trim());
      ' "${WP_CONF}" 2>/dev/null || true)"
      if [ -n "${PARSED_BIND}" ]; then
        WIREPROXY_PORT="${PARSED_BIND##*:}"
      fi
    else
      {
        printf 'WGConfig = %s\n\n' "${RAW_CONF}"
        printf '[http]\n'
        printf 'BindAddress = 127.0.0.1:%s\n' "${WIREPROXY_PORT}"
      } > "${WP_CONF}"
    fi
    chmod 600 "${WP_CONF}"

    if wireproxy -n -c "${WP_CONF}" >/dev/null 2>&1; then
      wireproxy -c "${WP_CONF}" &
      WP_READY=false
      for _i in 1 2 3 4 5 6 7 8 9 10; do
        if node -e '
          const net = require("net");
          const s = net.connect(Number(process.argv[1]), "127.0.0.1");
          s.setTimeout(300);
          s.on("connect", () => { s.destroy(); process.exit(0); });
          s.on("error", () => process.exit(1));
          s.on("timeout", () => { s.destroy(); process.exit(1); });
        ' "${WIREPROXY_PORT}" >/dev/null 2>&1; then
          WP_READY=true
          break
        fi
        sleep 0.5
      done
      if [ "${WP_READY}" = "true" ]; then
        if [ -z "${YTDLP_PROXY:-}" ]; then
          export YTDLP_PROXY="http://127.0.0.1:${WIREPROXY_PORT}"
          echo "[wireproxy] listening on 127.0.0.1:${WIREPROXY_PORT} (YTDLP_PROXY enabled)"
        else
          echo "[wireproxy] listening on 127.0.0.1:${WIREPROXY_PORT} (keeping explicit YTDLP_PROXY)"
        fi
      else
        echo "[wireproxy] did not open 127.0.0.1:${WIREPROXY_PORT} within 5s (non-fatal)"
      fi
    else
      echo "[wireproxy] invalid config (non-fatal):"
      wireproxy -n -c "${WP_CONF}" || true
    fi
  fi
fi

if [ "${YTMUSIC_INNERTUBE_ENABLED:-true}" != "false" ] && [ -f "/app/apps/api/dist/services/warmPlayerCache.js" ]; then
  node /app/apps/api/dist/services/warmPlayerCache.js || true
fi

if [ "${ENABLE_EMBEDDED_POT_PROVIDER:-true}" != "false" ] && [ -f "/opt/bgutil-pot-provider/build/main.js" ]; then
  POT_PORT="${POT_PROVIDER_PORT:-4416}"
  node /opt/bgutil-pot-provider/build/main.js --port "${POT_PORT}" --host 127.0.0.1 &
  if [ -z "${YTDLP_POT_PROVIDER_URL:-}" ]; then
    export YTDLP_POT_PROVIDER_URL="http://127.0.0.1:${POT_PORT}"
  fi
  (
    POT_URL="http://127.0.0.1:${POT_PORT}"
    PING_OK=false
    for _p in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
      if curl -fsS -m 5 "${POT_URL}/ping" >/dev/null 2>&1; then
        PING_OK=true
        break
      fi
      sleep 2
    done
    if [ "${PING_OK}" != "true" ]; then
      echo "[pot-provider] server did not respond to /ping within 30s (non-fatal)"
      exit 0
    fi
    POT_BODY="$(node -e '
      const p = (process.env.YTDLP_PROXY || "").trim();
      process.stdout.write(p ? JSON.stringify({ proxy: p }) : "{}");
    ')"
    for attempt in 1 2; do
      RESP="$(curl -sS -m 20 -w '\n%{http_code}' -X POST -H "Content-Type: application/json" -d "${POT_BODY}" "${POT_URL}/get_pot" 2>&1 || true)"
      HTTP_CODE="$(printf '%s\n' "${RESP}" | tail -n 1)"
      if [ "${HTTP_CODE}" = "200" ]; then
        echo "[pot-provider] warmed initial PO token (attempt ${attempt})"
        exit 0
      fi
      BODY_PREVIEW="$(printf '%s\n' "${RESP}" | sed '$d' | tr '\r\n' ' ' | cut -c1-160)"
      if [ -n "${YTDLP_PROXY:-}" ]; then
        BODY_PREVIEW="$(BODY_PREVIEW="${BODY_PREVIEW}" node -e '
          const p = (process.env.YTDLP_PROXY || "").trim();
          let body = process.env.BODY_PREVIEW || "";
          if (p) {
            let safe = "[invalid-proxy-url]";
            try {
              const u = new URL(p);
              if (u.username || u.password) { u.username = "***"; u.password = ""; }
              safe = u.toString();
            } catch {}
            body = body.split(p).join(safe);
          }
          process.stdout.write(body);
        ')"
      fi
      echo "[pot-provider] warm-up attempt ${attempt} failed (status=${HTTP_CODE:-err}): ${BODY_PREVIEW}"
      sleep 2
    done
    echo "[pot-provider] warm-up skipped (non-fatal)"
  ) &
fi

exec node /app/apps/api/dist/index.js
