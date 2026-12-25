#!/usr/bin/env bash
# Restores a backup made by scripts/backup.sh on a server that runs docker-compose.prod.yml.
#
#   scripts/restore.sh /var/backups/nit/20260131T020000Z            # onto an empty server
#   scripts/restore.sh /var/backups/nit/20260131T020000Z --replace  # deletes the current data
#
# Every dump is checked and loaded beside the current databases first. They are replaced only
# when all of them loaded, so a damaged backup changes nothing. See docs/deployment.md.
set -euo pipefail

BACKUP=$(cd "${1:?Usage: scripts/restore.sh <backup folder>/<time> [--replace]}" && pwd)
REPLACE=${2:-}
PHOTOS="$(dirname "$BACKUP")/photos"
cd "$(dirname "$0")/.."

compose() {
  docker compose -f docker-compose.prod.yml --env-file .env.production "$@"
}
pg() {
  compose exec -T postgres sh -c 'tool=$1; shift; exec "$tool" -U "$POSTGRES_USER" "$@"' pg "$@"
}
sql() {
  pg psql -d postgres -v ON_ERROR_STOP=1 -qAtc "$1" </dev/null
}
exists() {
  sql "select exists (select 1 from pg_database where datname = '$1')"
}

[ -f "$BACKUP/nit_main.dump" ] || { echo "No nit_main.dump in $BACKUP"; exit 1; }
(cd "$BACKUP" && sha256sum --check --quiet SHA256SUMS)
databases=$(cd "$BACKUP" && ls -- *.dump | sed 's/\.dump$//')
for database in $databases; do
  # The names become part of SQL below.
  [[ $database =~ ^nit_(main|mun_[a-z0-9_]{3,40})$ ]] || { echo "Unexpected: $database"; exit 1; }
done

compose up -d --wait postgres redis rustfs
# A new server has an empty nit_main. Anything else, also a half-finished restore, is data.
in_use=t
if [ "$(exists nit_main)" = t ]; then
  in_use=$(pg psql -d nit_main -Atc "select to_regclass('public.municipality') is not null" </dev/null)
fi
if [ "$in_use" = t ] && [ "$REPLACE" != --replace ]; then
  echo "This server already has data. Add --replace to delete it and restore this backup."
  exit 1
fi

for database in $databases; do
  sql "drop database if exists ${database}_restore with (force)"
  sql "create database ${database}_restore template template0"
  pg pg_restore --no-owner --exit-on-error -d "${database}_restore" <"$BACKUP/$database.dump"
  echo "$database: loaded"
done

# From here on the current data is replaced. It is set aside as <name>_old until the end, so if
# this stops halfway nothing is lost yet, and the same command can be run again.
compose stop api worker
for database in $databases; do
  if [ "$(exists "$database")" = t ]; then
    sql "drop database if exists ${database}_old with (force)"
    sql "select pg_terminate_backend(pid) from pg_stat_activity where datname = '$database'" >/dev/null
    sql "alter database $database rename to ${database}_old"
  fi
  sql "alter database ${database}_restore rename to $database"
done
# Queued jobs and counters belong to the old data. The worker finds unfinished work itself.
compose exec -T redis redis-cli flushall </dev/null >/dev/null

compose run --rm -T setup </dev/null # migrations newer than the backup, and the bucket
compose run --rm -T --no-deps --user "$(id -u):$(id -g)" -v "$PHOTOS:/backup:ro" \
  setup node packages/db/dist/cli/photos.js import /backup </dev/null
compose run --rm -T --no-deps setup node packages/db/dist/cli/republish-index.js </dev/null
for database in $databases; do
  sql "drop database if exists ${database}_old with (force)"
done
echo "Restored $BACKUP. Start the backend again: see docs/deployment.md."
