#!/usr/bin/env bash
# Backs up the database to the storage in RESTIC_REPOSITORY, encrypted, and keeps all backups of the last
# 3 days, so that one made before a mistake or an update survives the next, and one a day for 14 days.
# Runs in the `backup` container:  docker compose run --rm backup
set -euo pipefail
: "${RESTIC_REPOSITORY:?is empty in .env}" "${RESTIC_PASSWORD:?is empty in .env}"

# Tells the monitor. If it hears nothing for a day, it raises the alarm by itself.
tell_monitor() {
  [ -z "${BACKUP_PING_URL:-}" ] || curl --fail --silent --show-error --max-time 15 --retry 3 --output /dev/null "$BACKUP_PING_URL$1" || echo "The monitor could not be told." >&2
}
trap 'echo "BACKUP FAILED" >&2; tell_monitor /fail' ERR

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
dump=$work/eventapp.dump

restic cat config >/dev/null 2>&1 || restic init
restic unlock # a backup that was cut off leaves a lock; this removes only locks nobody has renewed for 30 minutes
# First to a file, so that a dump cut off halfway never becomes a backup
pg_dump --format=custom --file="$dump"
pg_restore --list "$dump" >/dev/null
restic backup --host backline --stdin --stdin-filename eventapp.dump <"$dump"
restic forget --group-by host --keep-within 3d --keep-daily 14 --prune
restic check
tell_monitor ""
echo "Backup done."
