#!/usr/bin/env bash
# Backs up a server that runs docker-compose.prod.yml, while it keeps running.
#
#   scripts/backup.sh /var/backups/nit
#
# Writes <folder>/<time>/ with one dump per database and their checksums, and keeps one
# copy of the photos in <folder>/photos. Dumps older than KEEP_DAYS (14) are deleted.
# Copy the folder to another machine as well. See docs/deployment.md.
set -euo pipefail
umask 077

TARGET=${1:?Usage: scripts/backup.sh <backup folder>}
KEEP_DAYS=${KEEP_DAYS:-14}
mkdir -p "$TARGET/photos"
TARGET=$(cd "$TARGET" && pwd)
cd "$(dirname "$0")/.."

compose() {
  docker compose -f docker-compose.prod.yml --env-file .env.production "$@"
}
# Runs a PostgreSQL tool in the database container, as the database user.
pg() {
  compose exec -T postgres sh -c 'tool=$1; shift; exec "$tool" -U "$POSTGRES_USER" "$@"' pg "$@"
}

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
WORK="$TARGET/$STAMP.partial"
mkdir "$WORK"

# The main database goes first. What a municipality receives after that is then only in the
# newer copy, and the worker brings the main database up to date after a restore.
databases=$(pg psql -d nit_main -Atc "select 'nit_main' union all (select db_ref->>'database' from municipality order by 1)")
for database in $databases; do
  pg pg_dump -Fc "$database" </dev/null >"$WORK/$database.dump"
  echo "$database: $(du -h "$WORK/$database.dump" | cut -f1)"
done

# Photos last, so every photo the dumps point to is in the copy.
compose run --rm -T --no-deps --user "$(id -u):$(id -g)" -v "$TARGET/photos:/backup" \
  setup node packages/db/dist/cli/photos.js export /backup </dev/null

(cd "$WORK" && sha256sum -- *.dump >SHA256SUMS)
# Only a finished backup gets the final name.
mv "$WORK" "$TARGET/$STAMP"

find "$TARGET" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*T[0-9]*Z*' \
  -mtime "+$KEEP_DAYS" -exec rm -r {} +
echo "Backup finished: $TARGET/$STAMP"
