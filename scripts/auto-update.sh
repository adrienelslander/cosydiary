#!/usr/bin/env bash
# =============================================================
#  Cosy Diary — mise à jour automatique du serveur
#
#  Regarde si la branche main a reçu de nouveaux commits sur GitHub
#  et, si oui, lance ./deploy.sh (sauvegarde, migration, redémarrage,
#  retour arrière automatique en cas d'échec).
#  Au redémarrage, le serveur prévient les téléphones par notification.
#
#  Usage (depuis le dossier de l'application) :
#      scripts/auto-update.sh --install     # vérifier toutes les 5 minutes (cron)
#      scripts/auto-update.sh --uninstall   # arrêter les vérifications
#      scripts/auto-update.sh               # vérifier maintenant
#      scripts/auto-update.sh --status      # voir l'état et le journal
# =============================================================
set -Euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRANCH="${DEPLOY_BRANCH:-main}"
STATE_DIR="${BACKUP_ROOT:-$HOME/cosydiary-backups}"
LOG="$STATE_DIR/auto-update.log"
FAILED="$STATE_DIR/auto-update.failed"
LOCK="$STATE_DIR/auto-update.lock"
MARK="# cosydiary-auto-update"
mkdir -p "$STATE_DIR"

case "${1:-}" in
    --install)
        command -v crontab >/dev/null || { echo "crontab introuvable (installez cron)"; exit 1; }
        # cron n'a pas le PATH de votre session (node, npm, pm2 installés via nvm…) : on le fige ici
        line="*/5 * * * * PATH=$PATH $APP_DIR/scripts/auto-update.sh >> $LOG 2>&1 $MARK"
        { crontab -l 2>/dev/null | grep -v "$MARK" || true; echo "$line"; } | crontab -
        echo "✔ Mise à jour automatique activée : vérification toutes les 5 minutes."
        echo "  Journal : $LOG"
        exit 0 ;;
    --uninstall)
        { crontab -l 2>/dev/null | grep -v "$MARK" || true; } | crontab -
        echo "✔ Mise à jour automatique désactivée."
        exit 0 ;;
    --status)
        if crontab -l 2>/dev/null | grep -q "$MARK"; then echo "Active (toutes les 5 minutes)"; else echo "Inactive"; fi
        [ -f "$FAILED" ] && echo "Dernier échec de déploiement : commit $(cat "$FAILED") (ignoré jusqu'au prochain commit)"
        [ -f "$LOG" ] && { echo "--- Journal ---"; tail -n 25 "$LOG"; }
        exit 0 ;;
    "") ;;
    *) echo "Option inconnue : $1"; exit 1 ;;
esac

# Une seule vérification à la fois
exec 9>"$LOCK"
flock -n 9 || exit 0

cd "$APP_DIR"
git fetch -q origin "$BRANCH" 2>/dev/null || { echo "$(date '+%F %T') GitHub injoignable, nouvel essai plus tard"; exit 0; }
LOCAL="$(git rev-parse HEAD)"
REMOTE="$(git rev-parse "origin/$BRANCH")"
[ "$LOCAL" = "$REMOTE" ] && exit 0

# Un commit dont le déploiement a échoué n'est pas retenté en boucle
if [ -f "$FAILED" ] && [ "$(cat "$FAILED")" = "$REMOTE" ]; then exit 0; fi

echo "$(date '+%F %T') Nouvelle version détectée : $(git log -1 --format='%h %s' "$REMOTE")"
if "$APP_DIR/deploy.sh" "$BRANCH"; then
    rm -f "$FAILED"
    echo "$(date '+%F %T') Déploiement réussi"
else
    echo "$REMOTE" > "$FAILED"
    echo "$(date '+%F %T') Échec du déploiement : la version précédente a été remise en place"
fi
