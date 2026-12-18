#!/usr/bin/env bash
# Urban Health Next — run every E2E check and write e2e/REPORT.md.
#   1. mock UI pass: web, admin, site, mobile (web export) with their mock flags, no API needed
#   2. infra/dev-db.sh → migrate + seed → start API (OTP_MODE=test, PAYMENTS_MODE=test)
#   3. API scenario suites (Vitest)
#   4. real-API UI pass
#   5. REPORT.md; stops everything this script started.
# Env: UI_FILES='<spec paths>' (re-run a subset), RUNS=2 (passes of API+real UI), SKIP_MOCK=1, SKIP_REAL=1, SKIP_API_TESTS=1, SKIP_REAL_UI=1, UI_APPS=web,admin,site,mobile, KEEP_RUNNING=1
set -uo pipefail
E2E="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$E2E/.." && pwd)"
RUN="$E2E/.run"; mkdir -p "$RUN" "$E2E/.results"
STATUS="$RUN/status.json"; echo '{}' > "$STATUS"
PIDS=()
PORTS=()   # ports this script started something on; cleanup kills whatever listens there (process groups)
STARTED_DB=0
# Own ports + own database so this never collides with the lanes' dev servers or resets their dev DB.
API_PORT=${E2E_API_PORT:-4010}; WEB_PORT=${E2E_WEB_PORT:-5273}; ADMIN_PORT=${E2E_ADMIN_PORT:-5274}; SITE_PORT=${E2E_SITE_PORT:-4421}; MOBILE_PORT=${E2E_MOBILE_PORT:-8181}
export API_URL="http://localhost:$API_PORT/v1"
export WEB_URL="http://localhost:$WEB_PORT" ADMIN_URL="http://localhost:$ADMIN_PORT" SITE_URL_LOCAL="http://localhost:$SITE_PORT" MOBILE_URL="http://localhost:$MOBILE_PORT"
E2E_DB=${E2E_DB:-uh_e2e}

note() { echo "[run-all] $*"; }
setstatus() { node -e "const f=process.argv[1];const j=JSON.parse(require('fs').readFileSync(f,'utf8'));j[process.argv[2]]=process.argv[3];require('fs').writeFileSync(f,JSON.stringify(j,null,1))" "$STATUS" "$1" "$2"; }

kill_port() { # kill the process group of whatever listens on this port
  local pid pg
  for pid in $(lsof -t -iTCP:"$1" -sTCP:LISTEN 2>/dev/null | sort -u); do
    pg=$(ps -o pgid= -p "$pid" 2>/dev/null | tr -d ' '); [ -n "$pg" ] && kill -- -"$pg" 2>/dev/null; kill "$pid" 2>/dev/null
  done
}
cleanup() {
  [ "${KEEP_RUNNING:-0}" = "1" ] && { note "KEEP_RUNNING=1, leaving processes up on ports: ${PORTS[*]:-}"; return; }
  for p in "${PIDS[@]:-}"; do [ -n "$p" ] && { kill -- -"$p" 2>/dev/null || kill "$p" 2>/dev/null || true; }; done
  for port in "${PORTS[@]:-}"; do [ -n "$port" ] && kill_port "$port"; done
  if [ "$STARTED_DB" = "1" ]; then
    PGBIN=$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)
    su postgres -c "$PGBIN/pg_ctl -D ${UH_PGDATA:-/tmp/uh-pg} stop -m fast" >/dev/null 2>&1 || true
    redis-cli -p 63790 shutdown nosave >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
trap "exit 143" INT TERM

wait_http() { # url seconds
  local url=$1 t=${2:-90}
  for _ in $(seq 1 "$t"); do curl -s -o /dev/null -m 3 "$url" && return 0; sleep 1; done
  return 1
}
port_free() { ! (echo > /dev/tcp/127.0.0.1/"$1") 2>/dev/null; }

ensure_deps() { # dir
  [ -f "$1/package.json" ] || return 1
  [ -d "$1/node_modules" ] || (cd "$1" && npm install --no-audit --no-fund >"$RUN/$(basename "$1")-install.log" 2>&1)
}

start_bg() { # name dir port cmd...
  local name=$1 dir=$2 port=$3; shift 3
  if ! port_free "$port"; then note "$name: port $port busy (stale e2e server?), killing it"; kill_port "$port"; sleep 2; fi
  (cd "$dir" && setsid "$@" >"$RUN/$name.log" 2>&1 & echo $! > "$RUN/$name.pid")
  PIDS+=("$(cat "$RUN/$name.pid")"); PORTS+=("$port"); echo "$port" > "$RUN/$name.port"
}
stop_bg() {
  local f="$RUN/$1.pid"; [ -f "$f" ] && { kill -- -"$(cat "$f")" 2>/dev/null || kill "$(cat "$f")" 2>/dev/null; rm -f "$f"; }
  [ -f "$RUN/$1.port" ] && { kill_port "$(cat "$RUN/$1.port")"; rm -f "$RUN/$1.port"; sleep 1; }
}

start_apps() { # mode: mock|real
  local mock=""; [ "$1" = "mock" ] && mock=1
  if ensure_deps "$ROOT/apps/web"; then
    start_bg web "$ROOT/apps/web" $WEB_PORT env VITE_API_MOCK="$mock" VITE_API_URL="$API_URL" npx vite --port $WEB_PORT --strictPort --bypass-lock
  else setstatus web "apps/web missing"; fi
  if ensure_deps "$ROOT/apps/admin"; then
    start_bg admin "$ROOT/apps/admin" $ADMIN_PORT env VITE_API_MOCK="$mock" VITE_API_URL="$API_URL" npx vite --port $ADMIN_PORT --strictPort --bypass-lock
  else setstatus admin "apps/admin missing"; fi
  if ensure_deps "$ROOT/apps/site"; then
    start_bg site "$ROOT/apps/site" $SITE_PORT sh -c "npx astro build && npx astro preview --port $SITE_PORT"
  else setstatus site "apps/site missing"; fi
  if ensure_deps "$ROOT/apps/mobile"; then
    # Production web export (no dev overlay), served with SPA fallback.
    start_bg mobile "$ROOT/apps/mobile" $MOBILE_PORT sh -c "EXPO_PUBLIC_API_MOCK='$mock' EXPO_PUBLIC_API_URL='$API_URL' EXPO_PUBLIC_PAYMENTS_MODE=test npx expo export --platform web --output-dir '$RUN/mobile-$1' --clear && node '$E2E/scripts/spa-serve.mjs' '$RUN/mobile-$1' $MOBILE_PORT"
  else setstatus mobile "apps/mobile missing"; fi
  for a in web:$WEB_PORT/ admin:$ADMIN_PORT/ site:$SITE_PORT/ mobile:$MOBILE_PORT/; do
    local n=${a%%:*} u="http://localhost:${a#*:}"
    if wait_http "$u" 180; then setstatus "$n ($1)" "up at $u"; else setstatus "$n ($1)" "did not start: $(tail -c 400 "$RUN/$n.log" 2>/dev/null | tr '\n' ' ')"; fi
  done

}
stop_apps() { for n in web admin site mobile; do stop_bg "$n"; done; }

cd "$E2E"
ensure_deps "$E2E"
npx playwright install chromium >/dev/null 2>&1 || true
node ui/gen-specs.mjs
node scripts/contract-diff.mjs >"$RUN/contract-diff.log" 2>&1 || true

# ---------------- 1. mock UI ----------------
if [ "${SKIP_MOCK:-0}" != "1" ]; then
  note "starting apps in mock mode"
  start_apps mock
  note "running UI specs (mock)"
  UI_MODE=mock npx playwright test --config ui/playwright.config.ts >"$RUN/ui-mock.log" 2>&1
  setstatus "ui mock run" "exit $? (log e2e/.run/ui-mock.log)"
  stop_apps
fi

# ---------------- 2. DB + API ----------------
if [ "${SKIP_REAL:-0}" != "1" ]; then
  if ! redis-cli -p 63790 ping >/dev/null 2>&1; then STARTED_DB=1; fi
  note "starting Postgres + Redis (infra/dev-db.sh)"
  if bash "$ROOT/infra/dev-db.sh" >"$RUN/db.log" 2>&1; then setstatus db "up ($(tail -1 "$RUN/db.log"))"; else setstatus db "FAILED: $(tail -c 300 "$RUN/db.log")"; fi
  psql -h 127.0.0.1 -p 54329 -U uh -d postgres -tc "select 1 from pg_database where datname='$E2E_DB'" | grep -q 1 || psql -h 127.0.0.1 -p 54329 -U uh -d postgres -c "create database $E2E_DB" >/dev/null
  export DATABASE_URL="postgresql://uh@127.0.0.1:54329/$E2E_DB" REDIS_URL="${E2E_REDIS_URL:-redis://127.0.0.1:63790/5}"
  API_OK=0
  if ensure_deps "$ROOT/services/api"; then
    note "migrating + seeding"
    (cd "$ROOT/services/api" && export DATABASE_URL && npx prisma migrate deploy >"$RUN/migrate.log" 2>&1) \
      && setstatus migrate ok || setstatus migrate "FAILED: $(tail -c 300 "$RUN/migrate.log")"
    (cd "$ROOT/services/api" && DATABASE_URL="$DATABASE_URL" npm run seed >"$RUN/seed.log" 2>&1) && setstatus seed ok || setstatus seed "FAILED: $(tail -c 300 "$RUN/seed.log")"
    start_bg api "$ROOT/services/api" $API_PORT env PORT=$API_PORT PUBLIC_BASE_URL="http://localhost:$API_PORT" DATABASE_URL="$DATABASE_URL" REDIS_URL="$REDIS_URL" NODE_ENV=development OTP_MODE=test PAYMENTS_MODE=test NOTIFY_MODE=test SUPPORT_BOT="${SUPPORT_BOT:-fake}" \
      RATE_LIMIT=false RUN_JOBS_IN_API=false E2E_TEST_HOOKS=1 CORS_ORIGINS=$WEB_URL,$ADMIN_URL,$MOBILE_URL,$SITE_URL_LOCAL,http://localhost:5173,http://localhost:5174 npx tsx src/main.ts
    if wait_http "${API_URL%/v1}/healthz" 90; then API_OK=1; setstatus api "up at $API_URL"; else setstatus api "did not start: $(tail -c 600 "$RUN/api.log" | tr '\n' ' ')"; fi
  else setstatus api "services/api missing"; fi

  # ---------------- 3+4. API scenarios and real UI, RUNS times (flake check) ----------------
  rm -f "$RUN/ui-identities.json" "$RUN/ui-identities-idx.json"
  if [ "$API_OK" = "1" ] && [ "${SKIP_REAL_UI:-0}" != "1" ]; then note "starting apps against the real API"; start_apps real; fi
  for n in $(seq 1 "${RUNS:-2}"); do
    mkdir -p "$E2E/.results/run$n"
    curl -s -X POST "$API_URL/test/reset-rate-limits" -H 'content-type: application/json' -d '{}' >/dev/null || true
    if [ "$API_OK" = "1" ] && [ "${SKIP_API_TESTS:-0}" != "1" ]; then
      note "pass $n: API scenario suites"
      rm -f "$RUN/tokens.json"
      npx vitest run --config api/vitest.config.ts >"$RUN/api-tests-$n.log" 2>&1
      setstatus "api tests (pass $n)" "exit $? (log e2e/.run/api-tests-$n.log)"
      cp .results/api.json ".results/run$n/api.json" 2>/dev/null || true
    fi
    if [ "$API_OK" = "1" ] && [ "${SKIP_REAL_UI:-0}" != "1" ]; then
      note "pass $n: UI specs against the real API"
      # Actionable work "later today" for every role (services/api seed --today). Late in the evening there is no
      # time left today, so seed as of 10:00 IST today instead (bookings then sit earlier today).
      SEED_ARGS="--today"; if [ "$(TZ=Asia/Kolkata date +%H)" -ge 21 ]; then SEED_ARGS="--today --now=$(TZ=Asia/Kolkata date +%Y-%m-%d)T10:00:00+05:30"; fi
      (cd "$ROOT/services/api" && DATABASE_URL="$DATABASE_URL" npm run seed -- $SEED_ARGS >"$RUN/seed-today-$n.log" 2>&1) || true
      rm -rf "$RUN/ui-state"
      UI_MODE=real npx playwright test --config ui/playwright.config.ts ${UI_FILES:-} >"$RUN/ui-real-$n.log" 2>&1
      setstatus "ui real (pass $n)" "exit $? (log e2e/.run/ui-real-$n.log)"
      cp .results/ui-real.json ".results/run$n/ui-real.json" 2>/dev/null || true
    fi
  done
  stop_apps
fi

# ---------------- 5. report ----------------
node scripts/report.mjs
note "done → e2e/REPORT.md"
