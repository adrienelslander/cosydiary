#!/usr/bin/env bash
# Restaure une sauvegarde (automatique quotidienne ou faite par deploy.sh).
# Usage : scripts/restore-backup.sh ~/cosydiary-backups/auto/2026-11-18
#         scripts/restore-backup.sh ~/cosydiary-backups/20261118-221500
set -Eeuo pipefail

BACKUP_DIR="${1:?Indiquez le dossier de sauvegarde}"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

env_get() { grep -E "^$1=" .env | tail -n1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' || true; }
DB_HOST="$(env_get DB_HOST)"; DB_HOST="${DB_HOST:-localhost}"
DB_PORT="$(env_get DB_PORT)"; DB_PORT="${DB_PORT:-3306}"
DB_USER="$(env_get DB_USER)"; DB_USER="${DB_USER:-cosyuser}"
DB_PASSWORD="$(env_get DB_PASSWORD)"
DB_NAME="$(env_get DB_NAME)"; DB_NAME="${DB_NAME:-CosyDiary}"
UPLOAD_DIR="$(env_get UPLOAD_DIR)"; UPLOAD_DIR="${UPLOAD_DIR:-public/uploads}"

if [ -f "$BACKUP_DIR/database.sql.gz" ]; then
    KIND=sql
elif [ -f "$BACKUP_DIR/database.json.gz" ]; then
    KIND=json
else
    echo "Aucune sauvegarde de base trouvée dans $BACKUP_DIR"; exit 1
fi

read -r -p "⚠ Remplacer la base « $DB_NAME » et compléter les photos avec la sauvegarde $(basename "$BACKUP_DIR") ? (oui/non) " answer
[ "$answer" = "oui" ] || { echo "Annulé."; exit 0; }

# Par précaution, sauvegarde de l'état actuel avant restauration
NOW_DIR="$HOME/cosydiary-backups/avant-restauration-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$NOW_DIR"
DUMP="$(command -v mariadb-dump || command -v mysqldump || true)"
if [ -n "$DUMP" ]; then
    MYSQL_PWD="$DB_PASSWORD" "$DUMP" -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" --single-transaction "$DB_NAME" | gzip > "$NOW_DIR/database.sql.gz"
    echo "✔ État actuel sauvegardé dans $NOW_DIR"
fi

if [ "$KIND" = sql ]; then
    CLIENT="$(command -v mariadb || command -v mysql)"
    gunzip -c "$BACKUP_DIR/database.sql.gz" | MYSQL_PWD="$DB_PASSWORD" "$CLIENT" -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" "$DB_NAME"
    echo "✔ Base restaurée"
else
    echo "ℹ Cette sauvegarde est au format JSON (mysqldump était absent du serveur)."
    echo "  Fichier : $BACKUP_DIR/database.json.gz — à réimporter manuellement si besoin."
fi

if [ -d "$BACKUP_DIR/uploads" ]; then
    mkdir -p "$UPLOAD_DIR"
    cp -an "$BACKUP_DIR/uploads/." "$UPLOAD_DIR/"
    echo "✔ Photos restaurées (fichiers manquants recopiés)"
fi

if [ -f "$BACKUP_DIR/commit.txt" ]; then
    COMMIT="$(cut -d' ' -f1 "$BACKUP_DIR/commit.txt")"
    echo "Pour revenir aussi au code de l'époque : git checkout $COMMIT && npm install && pm2 restart all"
fi
echo "Pensez à redémarrer l'application : pm2 restart cosydiary"
