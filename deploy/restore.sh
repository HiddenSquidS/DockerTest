#!/usr/bin/env bash
# Puts a backup back. Everything in the database now is replaced.
#   docker compose run --rm backup restore.sh list        which backups there are
#   docker compose run --rm backup restore.sh             the newest one
#   docker compose run --rm backup restore.sh 1a2b3c4d    the one with this id
# The database roles must exist: the db service creates them when it starts for the first time.
set -euo pipefail
: "${RESTIC_REPOSITORY:?is empty in .env}" "${RESTIC_PASSWORD:?is empty in .env}"

if [ "${1:-}" = list ]; then exec restic snapshots --host backline; fi
snapshot=${1:-latest}

roles=$(psql -X -At -c "SELECT count(*) FROM pg_roles WHERE rolname IN ('eventapp_web', 'migrator', 'app')")
if [ "$roles" != 3 ]; then
  echo "The database roles are missing. Run: docker compose exec db bash /docker-entrypoint-initdb.d/01-roles.sh" >&2
  exit 1
fi
open=$(psql -X -At -c "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND usename = 'app'")
if [ "$open" != 0 ]; then
  echo "The app is still running. Run: docker compose stop web worker" >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
restic dump --host backline "$snapshot" eventapp.dump >"$work/eventapp.dump"
pg_restore --list "$work/eventapp.dump" | grep -E 'Archive created at'

read -r -p 'This replaces everything in the database. Type "restore" to go on: ' answer
[ "$answer" = restore ] || { echo "Nothing was changed."; exit 1; }

# One transaction: either all of the backup is in place afterwards, or nothing has changed.
{
  cat <<'SQL'
SET client_min_messages = warning;
DROP SCHEMA IF EXISTS public, app, auth, drizzle CASCADE;
-- As PostgreSQL makes it; the backup only holds what differs from that
CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO PUBLIC;
COMMENT ON SCHEMA public IS 'standard public schema';
SQL
  pg_restore --file=- "$work/eventapp.dump"
} | psql -X --quiet --set ON_ERROR_STOP=1 --single-transaction --output /dev/null
echo "Restored. Start the app: docker compose up -d --wait"
