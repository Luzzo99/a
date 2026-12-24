#!/bin/sh
# Writes the file .env with new secrets: ./prepare.sh jarvis.example.com
set -eu
cd "$(dirname "$0")"

case "${1:-}" in
  '' | *[!a-zA-Z0-9.-]*)
    echo 'Uso: ./prepare.sh jarvis.example.com (solo il dominio, senza https://)' >&2
    exit 1
    ;;
esac
if [ -e .env ]; then
  echo 'Il file .env esiste già e non lo tocco: contiene le chiavi dei tuoi dati.' >&2
  exit 1
fi

umask 077
secret() { openssl rand -hex 32; }
sed \
  -e "s|^DOMAIN=.*|DOMAIN=$1|" \
  -e "s|^JWT_SECRET=.*|JWT_SECRET=$(secret)|" \
  -e "s|^ENCRYPTION_KEYS=.*|ENCRYPTION_KEYS=k1:$(openssl rand -base64 32)|" \
  -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(secret)|" \
  -e "s|^REDIS_PASSWORD=.*|REDIS_PASSWORD=$(secret)|" \
  -e "s|^BACKUP_PASSPHRASE=.*|BACKUP_PASSPHRASE=$(secret)|" \
  -e "s|^METRICS_TOKEN=.*|METRICS_TOKEN=$(secret)|" \
  -e "s|^GRAFANA_PASSWORD=.*|GRAFANA_PASSWORD=$(openssl rand -hex 12)|" \
  .env.example > .env.part
mv .env.part .env
mkdir -p backups

echo "Creato $(pwd)/.env"
echo 'Ora scrivi in quel file la chiave OpenAI (OPENAI_API_KEY), poi: docker compose up -d --build'
echo 'Conserva una copia di .env lontano dal server: senza, le copie di sicurezza non si aprono.'
