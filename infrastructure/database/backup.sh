#!/usr/bin/env bash
# Encrypted copy of the database. Runs every night in the container "backup"; to make one now:
#   docker compose exec backup bash /scripts/backup.sh
set -euo pipefail
# Encrypted: whoever can copy them away learns nothing from them.
umask 022

DIR=${BACKUP_DIR:-/backups}
CIPHER=(-aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE)

recent() {
  [ -n "$(find "$DIR" -name 'jarvis-*.dump.enc' -mmin -1600 -print -quit)" ]
}

make_copy() {
  local file
  file="$DIR/jarvis-$(date -u +%Y%m%dT%H%M%SZ).dump.enc"
  pg_dump --format=custom | openssl enc "${CIPHER[@]}" -out "$file.part"
  # It counts only if it can be read again, to the end.
  openssl enc -d "${CIPHER[@]}" -in "$file.part" | pg_restore --file=/dev/null
  mv "$file.part" "$file"
  psql --quiet --command "insert into backups (bytes) values ($(stat -c %s "$file"))"
  # Reached only after a good copy: old ones never leave the place empty.
  find "$DIR" -name 'jarvis-*.dump.enc' -mtime "+${BACKUP_DAYS:-14}" -delete
  echo "Copia riuscita: $(basename "$file"), $(du -h "$file" | cut -f1)"
}

case "${1:-}" in
  '') make_copy ;;
  --check) recent ;;
  --every-night)
    while true; do
      # As a separate process: inside a condition the shell would ignore the errors.
      recent || bash "$0" || echo 'Copia non riuscita: riprovo la prossima notte' >&2
      now=$(date +%s)
      next=$(date -d "${BACKUP_HOUR:-3}:00" +%s)
      if [ "$next" -le "$now" ]; then next=$((next + 86400)); fi
      sleep $((next - now)) &
      wait $!
      bash "$0" || echo 'Copia non riuscita: riprovo la prossima notte' >&2
    done
    ;;
  *)
    echo "Uso: backup.sh [--check | --every-night]" >&2
    exit 1
    ;;
esac
