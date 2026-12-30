#!/usr/bin/env bash
# Updates to the newest version, or to the one named in TAG in .env. The app is away for less than a minute.
set -euo pipefail
cd "$(dirname "$0")"

value() {
  local raw
  raw=$(sed -n "s/^$1=//p" .env | head -n 1 | tr -d '\r')
  raw="${raw#\'}"
  raw="${raw%\'}"
  raw="${raw#\"}"
  raw="${raw%\"}"
  printf '%s\n' "$raw"
}

update() {
  local tag
  tag=$(value TAG)
  image="$(value IMAGE):${tag:-latest}"
  echo "1/4 Backup, so that this update can be undone"
  docker compose run --rm -T backup
  echo "2/4 Download"
  docker pull "$image"
  docker run --rm --user root --volume "$PWD:/server" "$image" cp -r server/. /server/
  docker compose --profile backup pull --quiet
  echo "3/4 Restart"
  docker compose up -d --wait --remove-orphans
  docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile # it does not notice a changed file by itself
  echo "4/4 Remove old versions"
  docker image prune --force >/dev/null
  echo "Done."
}

# On one line, so that bash has read it all before the update replaces this file
update; exit
