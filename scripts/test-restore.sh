#!/usr/bin/env bash
# =============================================================
#  Cosy Diary — vérifier qu'une sauvegarde se restaure vraiment
#
#      ./scripts/test-restore.sh              # la plus récente
#      ./scripts/test-restore.sh 2026-11-25   # un jour précis
#
#  Restaure la sauvegarde dans une base TEMPORAIRE (cosydiary_restore_test), compare
#  avec la base en service, vérifie que chaque photo de la sauvegarde a bien son fichier,
#  puis supprime la base temporaire. La base en service et les photos ne sont jamais modifiées.
#  Utilise « sudo mariadb » (compte administrateur de MariaDB) pour créer la base temporaire.
# =============================================================
set -Eeuo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"
c_ok()   { printf '\033[32m✔ %s\033[0m\n' "$*"; }
c_info() { printf '\033[36m➜ %s\033[0m\n' "$*"; }
c_err()  { printf '\033[31m✖ %s\033[0m\n' "$*" >&2; }
env_get() { grep -E "^$1=" .env | tail -n1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' || true; }

ROOT="$(env_get BACKUP_DIR)"; ROOT="${ROOT:-$HOME/cosydiary-backups/auto}"
LIVE_DB="$(env_get DB_NAME)"; LIVE_DB="${LIVE_DB:-CosyDiary}"
TEST_DB="cosydiary_restore_test"
DAY="${1:-$(ls -1 "$ROOT" 2>/dev/null | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' | sort | tail -1)}"
DIR="$ROOT/$DAY"
[ -n "$DAY" ] && [ -f "$DIR/ok" ] || { c_err "Aucune sauvegarde complète trouvée dans $ROOT"; exit 1; }
DUMP="$DIR/database.sql.gz"
[ -f "$DUMP" ] || { c_err "$DUMP introuvable (sauvegarde au format JSON de secours : restauration manuelle)"; exit 1; }
c_info "Sauvegarde testée : $DIR"

SQL() { sudo mariadb -N -B "$@"; }
cleanup() { SQL -e "DROP DATABASE IF EXISTS \`$TEST_DB\`" >/dev/null 2>&1 || true; }
trap cleanup EXIT

cleanup
SQL -e "CREATE DATABASE \`$TEST_DB\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
c_info "Restauration dans la base temporaire $TEST_DB…"
gunzip -c "$DUMP" | sudo mariadb "$TEST_DB"
c_ok "Base restaurée sans erreur"

echo
printf '%-18s %12s %12s\n' "Table" "Sauvegarde" "En service"
FAIL=0
for t in users couples activities photos messages special_dates wishes films reactions chat_arrows; do
    a=$(SQL "$TEST_DB" -e "SELECT COUNT(*) FROM \`$t\`" 2>/dev/null || echo "—")
    b=$(SQL "$LIVE_DB" -e "SELECT COUNT(*) FROM \`$t\`" 2>/dev/null || echo "—")
    printf '%-18s %12s %12s\n' "$t" "$a" "$b"
done
echo

# Chaque photo / vocal de la sauvegarde a-t-il son fichier dans la sauvegarde ?
MISSING=0
while IFS= read -r f; do
    [ -z "$f" ] && continue
    [ -f "$DIR/uploads/$f" ] || { MISSING=$((MISSING + 1)); [ "$MISSING" -le 5 ] && echo "   manquant : $f"; }
done < <(SQL "$TEST_DB" -e "SELECT filename FROM photos UNION ALL SELECT attachment FROM messages WHERE attachment IS NOT NULL")
TOTAL=$(SQL "$TEST_DB" -e "SELECT (SELECT COUNT(*) FROM photos) + (SELECT COUNT(*) FROM messages WHERE attachment IS NOT NULL)")
if [ "$MISSING" -eq 0 ]; then
    c_ok "Les $TOTAL fichiers (photos, vidéos, vocaux) sont bien dans la sauvegarde"
else
    c_err "$MISSING fichier(s) sur $TOTAL absents de la sauvegarde"; FAIL=1
fi

[ "$FAIL" -eq 0 ] && c_ok "Sauvegarde du $DAY restaurable. Base temporaire supprimée, rien d'autre n'a été modifié." || exit 1
