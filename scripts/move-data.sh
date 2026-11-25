#!/usr/bin/env bash
# =============================================================
#  Cosy Diary — mettre les photos et les sauvegardes sur un autre disque
#
#  Sans argument : état des lieux (disques, place libre, taille des données). Rien n'est modifié.
#      ./scripts/move-data.sh
#  Avec un dossier cible (sur le gros disque) : déplacement.
#      ./scripts/move-data.sh /mnt/gros-disque/cosydiary
#
#  Ce qui est déplacé (seulement pour Cosy Diary : les autres applications ne sont pas touchées) :
#    - les photos, vidéos, vocaux, avatars, affiches   → CIBLE/uploads
#    - les sauvegardes de chaque nuit                  → CIBLE/backups/auto
#    - les sauvegardes faites à chaque déploiement     → CIBLE/backups/deploy
#  La base MariaDB, partagée avec d'autres applications, reste où elle est (ses sauvegardes, elles, iront sur le gros disque).
#
#  Sécurité :
#    - copie pendant que le site tourne, puis courte pause du seul processus Cosy Diary pour la dernière synchronisation ;
#    - vérification du nombre de fichiers et de la taille avant de basculer ;
#    - .env sauvegardé, retour automatique à l'ancienne configuration si le site ne redémarre pas ;
#    - les anciens dossiers ne sont PAS supprimés (à effacer à la main une fois rassuré, la commande est affichée).
# =============================================================
set -Eeuo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"
c_ok()   { printf '\033[32m✔ %s\033[0m\n' "$*"; }
c_info() { printf '\033[36m➜ %s\033[0m\n' "$*"; }
c_warn() { printf '\033[33m⚠ %s\033[0m\n' "$*"; }
c_err()  { printf '\033[31m✖ %s\033[0m\n' "$*" >&2; }

[ -f .env ] || { c_err "Fichier .env introuvable dans $APP_DIR"; exit 1; }
env_get() { grep -E "^$1=" .env | tail -n1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' || true; }
abs() { case "$1" in /*) printf '%s' "$1" ;; *) printf '%s/%s' "$APP_DIR" "$1" ;; esac; }

UPLOADS="$(env_get UPLOAD_DIR)"; UPLOADS="$(abs "${UPLOADS:-public/uploads}")"
NIGHTLY="$(env_get BACKUP_DIR)"; NIGHTLY="${NIGHTLY:-$HOME/cosydiary-backups/auto}"
DEPLOYS="$(env_get DEPLOY_BACKUP_DIR)"; DEPLOYS="${DEPLOYS:-$HOME/cosydiary-backups}"
PORT="$(env_get PORT)"; PORT="${PORT:-45000}"
size() { [ -e "$1" ] && du -sh "$1" 2>/dev/null | cut -f1 || echo "—"; }

# ---------- État des lieux ----------
if [ $# -eq 0 ]; then
    echo "== Disques =="
    lsblk -o NAME,SIZE,TYPE,FSTYPE,MOUNTPOINT 2>/dev/null || true
    echo
    df -h -x tmpfs -x devtmpfs -x squashfs -x overlay 2>/dev/null || df -h
    echo
    echo "== Données de Cosy Diary =="
    printf '  Photos et fichiers : %s  (%s, disque %s)\n' "$UPLOADS" "$(size "$UPLOADS")" "$(df --output=target "$UPLOADS" 2>/dev/null | tail -1)"
    printf '  Sauvegardes nuit   : %s  (%s)\n' "$NIGHTLY" "$(size "$NIGHTLY")"
    printf '  Sauvegardes déploiement : %s  (%s)\n' "$DEPLOYS" "$(size "$DEPLOYS")"
    echo
    echo "Pour déplacer : ./scripts/move-data.sh /point-de-montage-du-gros-disque/cosydiary"
    exit 0
fi

TARGET="$(abs "${1%/}")"
NEW_UPLOADS="$TARGET/uploads"
NEW_NIGHTLY="$TARGET/backups/auto"
NEW_DEPLOYS="$TARGET/backups/deploy"

[ "$NEW_UPLOADS" != "$UPLOADS" ] || { c_ok "Les photos sont déjà dans $NEW_UPLOADS"; exit 0; }
mkdir -p "$NEW_UPLOADS" "$NEW_NIGHTLY" "$NEW_DEPLOYS" || { c_err "Impossible de créer $TARGET (droits ?)"; exit 1; }
[ -w "$TARGET" ] || { c_err "$TARGET n'est pas accessible en écriture"; exit 1; }
command -v rsync >/dev/null || { c_err "rsync n'est pas installé (sudo apt install rsync)"; exit 1; }

# Place libre : données + 20 %
NEED_KB=$(( $(du -sk "$UPLOADS" 2>/dev/null | cut -f1 || echo 0) + $(du -sk "$NIGHTLY" 2>/dev/null | cut -f1 || echo 0) + $(du -sk "$DEPLOYS" 2>/dev/null | cut -f1 || echo 0) ))
NEED_KB=$(( NEED_KB * 12 / 10 ))
FREE_KB=$(df -Pk "$TARGET" | awk 'NR==2 {print $4}')
[ "$FREE_KB" -gt "$NEED_KB" ] || { c_err "Pas assez de place sur $TARGET : $(( FREE_KB / 1024 )) Mo libres, $(( NEED_KB / 1024 )) Mo nécessaires"; exit 1; }
c_ok "Place suffisante : $(( FREE_KB / 1048576 )) Go libres pour $(( NEED_KB / 1048576 + 1 )) Go"

# Processus PM2 de Cosy Diary (et seulement lui)
PM2_NAME="$(pm2 jlist 2>/dev/null | node -e '
    let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
        try {
            const list = JSON.parse(s);
            const p = list.find(x => x.pm2_env && x.pm2_env.pm_cwd === process.argv[1]) || list.find(x => /cosy/i.test(x.name));
            process.stdout.write(p ? String(p.name) : "");
        } catch (e) {}
    });' "$APP_DIR")"
[ -n "$PM2_NAME" ] || { c_err "Processus PM2 de Cosy Diary introuvable"; exit 1; }
c_info "Processus concerné : $PM2_NAME (les autres applications ne sont pas touchées)"

# 1. Copie à chaud
c_info "Copie des photos (le site reste en ligne)…"
rsync -a "$UPLOADS"/ "$NEW_UPLOADS"/
# Repère : sans lui (disque non monté), Cosy Diary refuse de démarrer plutôt que d'écrire au mauvais endroit
date -Iseconds > "$NEW_UPLOADS/.cosydiary-storage"
[ -d "$NIGHTLY" ] && { c_info "Copie des sauvegardes de chaque nuit…"; rsync -aH "$NIGHTLY"/ "$NEW_NIGHTLY"/; }
if [ -d "$DEPLOYS" ]; then
    c_info "Copie des sauvegardes de déploiement…"
    for d in "$DEPLOYS"/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]; do
        [ -d "$d" ] && rsync -aH "$d" "$NEW_DEPLOYS"/
    done
fi

# 2. Courte pause du seul Cosy Diary, dernière synchronisation, vérification
cp .env ".env.avant-deplacement"
restore() {
    c_err "Problème : retour à l'ancienne configuration (les anciens dossiers n'ont pas bougé)."
    cp ".env.avant-deplacement" .env
    pm2 restart "$PM2_NAME" --update-env >/dev/null 2>&1 || true
}
trap restore ERR
c_info "Pause de Cosy Diary le temps de la dernière synchronisation…"
pm2 stop "$PM2_NAME" >/dev/null
rsync -a --delete --exclude .cosydiary-storage "$UPLOADS"/ "$NEW_UPLOADS"/
OLD_N=$(find "$UPLOADS" -type f ! -name .cosydiary-storage | wc -l); NEW_N=$(find "$NEW_UPLOADS" -type f ! -name .cosydiary-storage | wc -l)
OLD_B=$(du -sb --exclude .cosydiary-storage "$UPLOADS" | cut -f1); NEW_B=$(du -sb --exclude .cosydiary-storage "$NEW_UPLOADS" | cut -f1)
[ "$OLD_N" -eq "$NEW_N" ] && [ "$OLD_B" -eq "$NEW_B" ] || { c_err "Copie incomplète ($OLD_N/$NEW_N fichiers)"; false; }
c_ok "$NEW_N fichiers copiés à l'identique"

# 3. Nouvelle configuration
set_env() {
    if grep -qE "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else printf '%s=%s\n' "$1" "$2" >> .env; fi
}
set_env UPLOAD_DIR "$NEW_UPLOADS"
set_env BACKUP_DIR "$NEW_NIGHTLY"
set_env DEPLOY_BACKUP_DIR "$NEW_DEPLOYS"
set_env STORAGE_CHECK true

# 4. Redémarrage et vérification
pm2 restart "$PM2_NAME" --update-env >/dev/null
for i in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:$PORT/api/health" 2>/dev/null | grep -q '"ok"'; then
        trap - ERR
        pm2 save >/dev/null 2>&1 || true
        c_ok "Cosy Diary utilise maintenant $TARGET"
        echo
        echo "Vérifiez dans l'application que les photos s'affichent. Ensuite (dans une semaine par exemple),"
        echo "vous pourrez libérer l'ancien disque :"
        echo "    rm -rf \"$UPLOADS\" \"$NIGHTLY\" && rm -rf \"$DEPLOYS\"/[0-9]*-[0-9]*"
        echo "Ancienne configuration gardée dans .env.avant-deplacement"
        exit 0
    fi
    sleep 1
done
c_err "Le serveur ne répond pas après le redémarrage."
false
