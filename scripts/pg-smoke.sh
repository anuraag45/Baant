#!/usr/bin/env bash
# End-to-end check on real PostgreSQL. Run after `npm run build`:
#   npm run smoke:pg
# Starts a throwaway PostgreSQL (scripts/pg-dev.mjs), applies migrations, runs `next start` against
# it, checks /api/health and runs scripts/sync-smoke.mjs. SMOKE_PORT picks the app port (default 3917).
set -u
# Always use a fresh throwaway database, never a DATABASE_URL that happens to be in the shell.
if [ -z "${BAANT_SMOKE_INNER:-}" ]; then
  BAANT_SMOKE_INNER=1 exec node scripts/pg-dev.mjs --temp -- bash "$0"
fi
PORT="${SMOKE_PORT:-3917}"
LOG="$(mktemp -d)/next.log"
npx next start -p "$PORT" >"$LOG" 2>&1 &
NEXT_PID=$!
trap 'kill $NEXT_PID 2>/dev/null; wait $NEXT_PID 2>/dev/null' EXIT
for _ in $(seq 1 60); do
  curl -s -o /dev/null "http://localhost:$PORT/api/health" && break
  sleep 1
done
HEALTH="$(curl -s "http://localhost:$PORT/api/health")"
echo "health: $HEALTH"
case "$HEALTH" in
  *'"ok":true'*'"store":"postgres"'*) ;;
  *) echo "FAIL health check (server log: $LOG)"; exit 1 ;;
esac
node scripts/sync-smoke.mjs "http://localhost:$PORT"
