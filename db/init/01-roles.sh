#!/usr/bin/env bash
# Creates the database roles. Runs once, when the database is first created (docker-entrypoint-initdb.d),
# and by hand before restoring a backup on a new server. Safe to run again.
#   eventapp_web  no login; holds the rights of the app
#   migrator      owns the database; runs migrations, server commands and backups
#   app           what web and worker connect as; row-level security applies to it
set -euo pipefail
: "${MIGRATOR_PASSWORD:?}" "${APP_PASSWORD:?}"
DB=${POSTGRES_DB:-eventapp}
psql -X -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname "$DB" \
  -v db="$DB" -v migrator_password="$MIGRATOR_PASSWORD" -v app_password="$APP_PASSWORD" <<'SQL'
SELECT 'CREATE ROLE eventapp_web NOLOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'eventapp_web') \gexec
SELECT 'CREATE ROLE migrator LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'migrator') \gexec
SELECT 'CREATE ROLE app LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app') \gexec
ALTER ROLE migrator PASSWORD :'migrator_password';
ALTER ROLE app PASSWORD :'app_password';
GRANT eventapp_web TO app;
ALTER ROLE app SET idle_in_transaction_session_timeout = '60s';
ALTER DATABASE :"db" OWNER TO migrator;
ALTER SCHEMA public OWNER TO migrator;
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO app;
SQL
