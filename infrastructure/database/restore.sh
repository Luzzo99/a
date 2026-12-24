#!/usr/bin/env bash
# Puts back a copy of the database. The database of today is not deleted: it only changes name.
#   docker compose stop api worker
#   docker compose exec backup bash /scripts/restore.sh jarvis-20260101T030000Z.dump.enc
#   docker compose start api worker
set -euo pipefail

DIR=${BACKUP_DIR:-/backups}
CIPHER=(-aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE)
NAME=$PGDATABASE

if [ $# -ne 1 ] || [ ! -f "$DIR/$(basename "$1")" ]; then
  echo 'Uso: restore.sh nome-della-copia. Copie presenti:' >&2
  find "$DIR" -name 'jarvis-*.dump.enc' -printf '  %f\n' | sort >&2
  exit 1
fi
file="$DIR/$(basename "$1")"
fresh="${NAME}_restoring"
aside="${NAME}_$(date -u +%Y%m%dt%H%M%S)"

busy=$(psql --dbname=postgres --tuples-only --no-align --command \
  "select count(*) from pg_stat_activity where datname = '$NAME'")
if [ "$busy" -ne 0 ]; then
  echo 'Il database è in uso. Prima ferma il server: docker compose stop api worker' >&2
  exit 1
fi

# What a failed attempt left behind.
dropdb --if-exists "$fresh"
createdb --template=template0 "$fresh"
openssl enc -d "${CIPHER[@]}" -in "$file" |
  pg_restore --dbname="$fresh" --no-owner --exit-on-error

# Only a complete copy takes the place of the database of today.
psql --dbname=postgres --quiet --set ON_ERROR_STOP=1 --single-transaction <<SQL
alter database "$NAME" rename to "$aside";
alter database "$fresh" rename to "$NAME";
SQL
echo "Ripristinata la copia $(basename "$file")."
echo "Il database di prima si chiama ora $aside. Quando non serve più: dropdb $aside"
