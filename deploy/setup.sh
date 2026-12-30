#!/usr/bin/env bash
# First steps on the server, as root, in the folder of the app. Creates .env with random passwords and push keys,
# and the nightly backup. Safe to run again: what is filled in stays.
#   bash setup.sh ghcr.io/your-account/backline
set -euo pipefail
cd "$(dirname "$0")"
umask 077
[ -f .env ] || cp server.env.example .env
chmod 600 .env

value() {
  local raw
  raw=$(sed -n "s/^$1=//p" .env | head -n 1 | tr -d '\r')
  raw="${raw#\'}"
  raw="${raw%\'}"
  raw="${raw#\"}"
  raw="${raw%\"}"
  printf '%s\n' "$raw"
}
fill() { [ -n "$(value "$1")" ] || sed -i "s|^$1=.*|$1=$2|" .env; }

[ $# -eq 0 ] || fill IMAGE "$1"
image=$(value IMAGE)
[ -n "$image" ] || { echo "Usage: bash setup.sh ghcr.io/your-account/backline" >&2; exit 1; }
tag=$(value TAG)
tag=${tag:-latest}
for name in POSTGRES_PASSWORD MIGRATOR_PASSWORD APP_PASSWORD BETTER_AUTH_SECRET RESTIC_PASSWORD; do
  fill "$name" "$(openssl rand -hex 32)"
done
if [ -z "$(value VAPID_PRIVATE_KEY)" ]; then
  keys=$(docker run --rm "$image:$tag" node create-vapid-keys.mjs)
  fill VAPID_PUBLIC_KEY "$(sed -n 's/^VAPID_PUBLIC_KEY=//p' <<<"$keys")"
  fill VAPID_PRIVATE_KEY "$(sed -n 's/^VAPID_PRIVATE_KEY=//p' <<<"$keys")"
fi

cat >"${CRON_FILE:-/etc/cron.d/backline}" <<CRON
# Nightly backup of Backline, written by setup.sh
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
17 3 * * * root cd "$PWD" && docker compose run --rm -T backup >backup.log 2>&1
CRON
chmod 644 "${CRON_FILE:-/etc/cron.d/backline}"

echo "Ready. Now fill in the empty settings: nano .env"
