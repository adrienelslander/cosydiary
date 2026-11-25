#!/usr/bin/env bash
# =============================================================
#  Cosy Diary — déploiement sécurisé
#
#  Usage (depuis le dossier de l'application sur le serveur) :
#      ./deploy.sh                 # déploie la branche par défaut
#      ./deploy.sh main            # déploie une autre branche
#
#  Étapes :
#   1. Sauvegarde complète : base de données (mysqldump) + photos
#   2. Récupération du code (git), sans jamais écraser vos fichiers locaux
#   3. npm install + migration de la base (ajouts uniquement)
#   4. Redémarrage PM2 + vérification
#   5. En cas d'échec : retour automatique à la version précédente
# =============================================================
set -Eeuo pipefail

BRANCH="${1:-${BRANCH:-${DEPLOY_BRANCH:-main}}}"
APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"
BACKUP_ROOT="${BACKUP_ROOT:-}"
STAMP="$(date +%Y%m%d-%H%M%S)"

cd "$APP_DIR"

c_ok()   { printf '\033[32m✔ %s\033[0m\n' "$*"; }
c_info() { printf '\033[36m➜ %s\033[0m\n' "$*"; }
c_warn() { printf '\033[33m⚠ %s\033[0m\n' "$*"; }
c_err()  { printf '\033[31m✖ %s\033[0m\n' "$*" >&2; }

# ---------- Vérifications ----------
[ -f .env ] || { c_err "Fichier .env introuvable dans $APP_DIR"; exit 1; }
command -v git  >/dev/null || { c_err "git n'est pas installé"; exit 1; }
command -v node >/dev/null || { c_err "node n'est pas installé"; exit 1; }
command -v npm  >/dev/null || { c_err "npm n'est pas installé"; exit 1; }
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 16 ] || { c_err "Node.js $NODE_MAJOR détecté : la version 16 minimum est requise"; exit 1; }

# Lire la configuration (.env) sans l'exécuter
env_get() { grep -E "^$1=" .env | tail -n1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' || true; }
DB_HOST="$(env_get DB_HOST)"; DB_HOST="${DB_HOST:-localhost}"
DB_PORT="$(env_get DB_PORT)"; DB_PORT="${DB_PORT:-3306}"
DB_USER="$(env_get DB_USER)"; DB_USER="${DB_USER:-cosyuser}"
DB_PASSWORD="$(env_get DB_PASSWORD)"
DB_NAME="$(env_get DB_NAME)"; DB_NAME="${DB_NAME:-CosyDiary}"
PORT="$(env_get PORT)"; PORT="${PORT:-45000}"
UPLOAD_DIR="$(env_get UPLOAD_DIR)"; UPLOAD_DIR="${UPLOAD_DIR:-public/uploads}"
# Sauvegardes de déploiement : DEPLOY_BACKUP_DIR dans .env (de préférence sur le même disque que les photos :
# les photos y sont copiées en liens physiques, ce qui ne marche que sur un même disque)
[ -n "$BACKUP_ROOT" ] || BACKUP_ROOT="$(env_get DEPLOY_BACKUP_DIR)"
BACKUP_ROOT="${BACKUP_ROOT:-$HOME/cosydiary-backups}"
BACKUP_DIR="$BACKUP_ROOT/$STAMP"
JWT_SECRET_VALUE="$(env_get JWT_SECRET)"
if [ -z "$JWT_SECRET_VALUE" ] || [ "$JWT_SECRET_VALUE" = "votre_secret_jwt_tres_securise" ]; then
    c_warn "JWT_SECRET absent ou non sûr dans .env : un secret aléatoire sera généré et conservé en base."
    c_warn "Conséquence unique : chacun devra se reconnecter une fois après ce déploiement."
fi

# Modifications locales sur des fichiers suivis par git → on s'arrête (rien n'est écrasé)
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    c_err "Des fichiers ont été modifiés directement sur le serveur :"
    git status --short --untracked-files=no
    echo "  Pour les mettre de côté (récupérables avec 'git stash pop') puis relancer :"
    echo "      git stash push -m \"avant-deploiement-$STAMP\" && ./deploy.sh $BRANCH"
    exit 1
fi

PREV_COMMIT="$(git rev-parse HEAD)"
PREV_BRANCH="$(git rev-parse --abbrev-ref HEAD)"

# ---------- 1. Sauvegarde ----------
c_info "Sauvegarde dans $BACKUP_DIR"
mkdir -p "$BACKUP_DIR"
echo "$PREV_COMMIT $PREV_BRANCH" > "$BACKUP_DIR/commit.txt"
cp .env "$BACKUP_DIR/env.backup"

if command -v mysqldump >/dev/null || command -v mariadb-dump >/dev/null; then
    DUMP="$(command -v mariadb-dump || command -v mysqldump)"
    if MYSQL_PWD="$DB_PASSWORD" "$DUMP" -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" \
        --single-transaction --routines --default-character-set=utf8mb4 "$DB_NAME" \
        | gzip > "$BACKUP_DIR/database.sql.gz"; then
        c_ok "Base de données sauvegardée ($(du -h "$BACKUP_DIR/database.sql.gz" | cut -f1))"
    else
        c_err "La sauvegarde de la base a échoué : déploiement annulé (rien n'a été modifié)."
        exit 1
    fi
else
    c_err "mysqldump introuvable : impossible de sauvegarder la base. Déploiement annulé."
    exit 1
fi

if [ -d "$UPLOAD_DIR" ]; then
    # Liens physiques : instantané immédiat qui ne prend presque pas de place,
    # et les fichiers restent dans la sauvegarde même s'ils sont supprimés ensuite.
    if cp -al "$UPLOAD_DIR" "$BACKUP_DIR/uploads" 2>/dev/null; then :; else cp -a "$UPLOAD_DIR" "$BACKUP_DIR/uploads"; fi
    c_ok "Photos sauvegardées ($(find "$BACKUP_DIR/uploads" -type f | wc -l | tr -d ' ') fichiers)"
fi

# ---------- Retour arrière ----------
PM2_NAME=""
rollback() {
    c_err "Échec du déploiement : retour à la version précédente ($PREV_COMMIT)…"
    git checkout -q "$PREV_BRANCH" 2>/dev/null || true
    git reset -q --hard "$PREV_COMMIT"
    npm install --omit=dev --no-audit --no-fund >/dev/null 2>&1 || true
    if [ -n "$PM2_NAME" ]; then pm2 restart "$PM2_NAME" --update-env >/dev/null 2>&1 || true; fi
    c_warn "L'ancienne version est relancée. Vos données n'ont pas été supprimées."
    c_warn "Sauvegarde disponible : $BACKUP_DIR  (restauration : scripts/restore-backup.sh $BACKUP_DIR)"
    exit 1
}

# ---------- 2. Code ----------
c_info "Récupération de la branche $BRANCH"
git fetch origin "$BRANCH"
if git show-ref --verify --quiet "refs/heads/$BRANCH"; then
    git checkout -q "$BRANCH"
    git merge --ff-only "origin/$BRANCH" || { c_err "Impossible d'avancer la branche $BRANCH proprement."; git checkout -q "$PREV_BRANCH"; exit 1; }
else
    git checkout -q -b "$BRANCH" "origin/$BRANCH"
fi
c_ok "Code à jour : $(git log -1 --format='%h %s')"

trap rollback ERR

# ---------- 3. Dépendances + migration ----------
c_info "Installation des dépendances"
npm install --omit=dev --no-audit --no-fund
c_info "Migration de la base de données (ajouts uniquement)"
node db/migrate.js

# ---------- 4. Redémarrage PM2 ----------
if command -v pm2 >/dev/null; then
    PM2_NAME="$(pm2 jlist 2>/dev/null | node -e '
        let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
            try {
                const list = JSON.parse(s);
                const dir = process.argv[1];
                const p = list.find(x => x.pm2_env && x.pm2_env.pm_cwd === dir)
                       || list.find(x => /cosy/i.test(x.name));
                process.stdout.write(p ? String(p.name) : "");
            } catch (e) {}
        });' "$APP_DIR")"
    if [ -n "$PM2_NAME" ]; then
        c_info "Redémarrage du processus PM2 « $PM2_NAME »"
        pm2 restart "$PM2_NAME" --update-env
    else
        PM2_NAME="cosydiary"
        c_info "Aucun processus PM2 trouvé : démarrage de « $PM2_NAME »"
        pm2 start server.js --name "$PM2_NAME"
    fi
    pm2 save >/dev/null 2>&1 || true
else
    c_err "PM2 introuvable."
    false
fi

# ---------- Vérification ----------
c_info "Vérification du serveur sur le port $PORT"
for i in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:$PORT/api/health" 2>/dev/null | grep -q '"ok"'; then
        trap - ERR
        c_ok "Cosy Diary $(node -p 'require("./package.json").version') est en ligne 🎉"
        echo "   Sauvegarde : $BACKUP_DIR"
        # On garde les 10 dernières sauvegardes de déploiement (dossiers datés AAAAMMJJ-HHMMSS uniquement :
        # jamais « auto/ », les sauvegardes de chaque nuit, qui peut se trouver dans le même dossier)
        ls -1dt "$BACKUP_ROOT"/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]/ 2>/dev/null | tail -n +11 | xargs -r rm -rf
        exit 0
    fi
    sleep 1
done
c_err "Le serveur ne répond pas. Derniers journaux :"
pm2 logs "$PM2_NAME" --lines 30 --nostream 2>/dev/null || true
false
