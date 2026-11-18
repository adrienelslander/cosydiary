#!/usr/bin/env bash
# Restaure une sauvegarde créée par deploy.sh
# Usage : scripts/restore-backup.sh ~/cosydiary-backups/20261118-221500
set -Eeuo pipefail

BACKUP_DIR="${1:?Indiquez le dossier de sauvegarde}"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

[ -f "$BACKUP_DIR/database.sql.gz" ] || { echo "Sauvegarde introuvable : $BACKUP_DIR/database.sql.gz"; exit 1; }

env_get() { grep -E "^$1=" .env | tail -n1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' || true; }
DB_HOST="$(env_get DB_HOST)"; DB_HOST="${DB_HOST:-localhost}"
DB_PORT="$(env_get DB_PORT)"; DB_PORT="${DB_PORT:-3306}"
DB_USER="$(env_get DB_USER)"; DB_USER="${DB_USER:-cosyuser}"
DB_PASSWORD="$(env_get DB_PASSWORD)"
DB_NAME="$(env_get DB_NAME)"; DB_NAME="${DB_NAME:-CosyDiary}"

read -r -p "⚠ Remplacer la base « $DB_NAME » et les photos par la sauvegarde $(basename "$BACKUP_DIR") ? (oui/non) " answer
[ "$answer" = "oui" ] || { echo "Annulé."; exit 0; }

CLIENT="$(command -v mariadb || command -v mysql)"
gunzip -c "$BACKUP_DIR/database.sql.gz" | MYSQL_PWD="$DB_PASSWORD" "$CLIENT" -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" "$DB_NAME"
echo "✔ Base restaurée"

if [ -d "$BACKUP_DIR/uploads" ]; then
    cp -an "$BACKUP_DIR/uploads/." public/uploads/
    echo "✔ Photos restaurées (fichiers manquants recopiés)"
fi

read -r _ COMMIT_BRANCH < "$BACKUP_DIR/commit.txt" || true
COMMIT="$(cut -d' ' -f1 "$BACKUP_DIR/commit.txt")"
echo "Pour revenir aussi au code de l'époque : git checkout ${COMMIT_BRANCH:-main} && git reset --hard $COMMIT && npm install && pm2 restart all"
