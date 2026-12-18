#!/usr/bin/env bash
# Starts Postgres (port 54329) and Redis (port 63790) without Docker, for local dev and CI sandboxes.
set -euo pipefail
PGBIN=$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)
DATA=${UH_PGDATA:-/tmp/uh-pg}
if [ ! -d "$DATA" ]; then
  mkdir -p "$DATA"; chown -R postgres "$DATA" 2>/dev/null || true
  su postgres -c "$PGBIN/initdb -D $DATA -U uh --auth=trust" >/dev/null 2>&1 || $PGBIN/initdb -D "$DATA" -U uh --auth=trust >/dev/null
fi
(su postgres -c "$PGBIN/pg_ctl -D $DATA -o '-p 54329 -k /tmp' -l $DATA/log status" >/dev/null 2>&1) || \
  su postgres -c "$PGBIN/pg_ctl -D $DATA -o '-p 54329 -k /tmp' -l $DATA/log start -w" >/dev/null
psql -h 127.0.0.1 -p 54329 -U uh -d postgres -tc "select 1 from pg_database where datname='uh'" | grep -q 1 || psql -h 127.0.0.1 -p 54329 -U uh -d postgres -c "create database uh" >/dev/null
psql -h 127.0.0.1 -p 54329 -U uh -d postgres -tc "select 1 from pg_database where datname='uh_test'" | grep -q 1 || psql -h 127.0.0.1 -p 54329 -U uh -d postgres -c "create database uh_test" >/dev/null
redis-cli -p 63790 ping >/dev/null 2>&1 || redis-server --port 63790 --daemonize yes >/dev/null
echo "DATABASE_URL=postgresql://uh@127.0.0.1:54329/uh  REDIS_URL=redis://127.0.0.1:63790"
