#!/usr/bin/env bash
# =============================================================
#  Cosy Diary — surveillance du site
#
#  Toutes les 5 minutes : le site répond-il ? Sinon, redémarrage
#  automatique (PM2) puis alerte à l'administrateur s'il reste
#  arrêté (e-mail si configuré + notification), et message quand
#  il est rétabli. Surveille aussi l'espace disque restant.
#
#  Usage (depuis le dossier de l'application) :
#      scripts/watchdog.sh --install     # activer (cron, toutes les 5 minutes)
#      scripts/watchdog.sh --uninstall   # désactiver
#      scripts/watchdog.sh --status      # état et journal
#      scripts/watchdog.sh               # vérifier maintenant
# =============================================================
set -Euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
STATE_DIR="${BACKUP_ROOT:-$HOME/cosydiary-backups}"
LOG="$STATE_DIR/watchdog.log"
DOWN_FLAG="$STATE_DIR/watchdog.down"
DISK_FLAG="$STATE_DIR/watchdog.disk"
MARK="# cosydiary-watchdog"
MIN_FREE_MB="${WATCHDOG_MIN_FREE_MB:-2048}"
mkdir -p "$STATE_DIR"

case "${1:-}" in
    --install)
        command -v crontab >/dev/null || { echo "crontab introuvable (installez cron)"; exit 1; }
        line="*/5 * * * * PATH=$PATH $APP_DIR/scripts/watchdog.sh >> $LOG 2>&1 $MARK"
        { crontab -l 2>/dev/null | grep -v "$MARK" || true; echo "$line"; } | crontab -
        echo "✔ Surveillance activée : vérification toutes les 5 minutes."
        echo "  Alertes : e-mail (si SMTP configuré, à ALERT_EMAIL ou à l'administrateur) + notification."
        echo "  Journal : $LOG"
        exit 0 ;;
    --uninstall)
        { crontab -l 2>/dev/null | grep -v "$MARK" || true; } | crontab -
        echo "✔ Surveillance désactivée."
        exit 0 ;;
    --status)
        if crontab -l 2>/dev/null | grep -q "$MARK"; then echo "Active (toutes les 5 minutes)"; else echo "Inactive"; fi
        [ -f "$DOWN_FLAG" ] && echo "Incident en cours depuis $(cat "$DOWN_FLAG")"
        [ -f "$LOG" ] && { echo "--- Journal ---"; tail -n 20 "$LOG"; }
        exit 0 ;;
    "") ;;
    *) echo "Option inconnue : $1"; exit 1 ;;
esac

cd "$APP_DIR"
env_get() { grep -E "^$1=" .env 2>/dev/null | tail -n1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//' || true; }
PORT="${WATCHDOG_PORT:-$(env_get PORT)}"; PORT="${PORT:-45000}"
now() { date '+%F %T'; }
healthy() { curl -fsS -m 10 "http://127.0.0.1:$PORT/api/health" 2>/dev/null | grep -q '"ok"'; }
alert() { node "$APP_DIR/scripts/alert.js" "$@" >/dev/null 2>&1 || true; }

# Une mise à jour automatique est en cours : ne pas interférer
if [ -e "$STATE_DIR/auto-update.lock" ] && ! flock -n "$STATE_DIR/auto-update.lock" true 2>/dev/null; then exit 0; fi

if healthy; then
    if [ -f "$DOWN_FLAG" ]; then
        echo "$(now) Site rétabli (incident depuis $(cat "$DOWN_FLAG"))"
        alert site-up "site rétabli" "Cosy Diary répond de nouveau (arrêté depuis $(cat "$DOWN_FLAG"))."
        rm -f "$DOWN_FLAG"
    fi
else
    sleep 20
    if ! healthy; then
        echo "$(now) Le site ne répond pas : redémarrage"
        if command -v pm2 >/dev/null; then
            NAME="$(pm2 jlist 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const l=JSON.parse(s);const p=l.find(x=>x.pm2_env&&x.pm2_env.pm_cwd===process.argv[1])||l.find(x=>/cosy/i.test(x.name));process.stdout.write(p?String(p.name):"")}catch(e){}})' "$APP_DIR")"
            [ -n "$NAME" ] && pm2 restart "$NAME" --update-env >/dev/null 2>&1 || true
        fi
        sleep 25
        if healthy; then
            echo "$(now) Redémarrage réussi"
        elif [ ! -f "$DOWN_FLAG" ]; then
            now > "$DOWN_FLAG"
            echo "$(now) Toujours arrêté après redémarrage : alerte envoyée"
            alert site-down "le site ne répond plus" "Cosy Diary ne répond plus, même après un redémarrage automatique. Consultez : pm2 logs cosydiary"
        fi
    fi
fi

# Espace disque (photos, sauvegardes)
FREE_MB="$(df -Pm "$APP_DIR" | awk 'NR==2 {print $4}')"
if [ -n "$FREE_MB" ] && [ "$FREE_MB" -lt "$MIN_FREE_MB" ]; then
    if [ ! -f "$DISK_FLAG" ]; then
        touch "$DISK_FLAG"
        echo "$(now) Espace disque faible : ${FREE_MB} Mo"
        alert disk "espace disque faible" "Il ne reste que ${FREE_MB} Mo sur le disque du serveur : les photos et sauvegardes risquent d'échouer."
    fi
else
    rm -f "$DISK_FLAG"
fi
