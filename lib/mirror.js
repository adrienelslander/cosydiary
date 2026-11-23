/**
 * Copie externe des sauvegardes : une sauvegarde sur le même disque que le site
 * ne protège pas d'une panne de ce disque. Après chaque sauvegarde nocturne :
 *
 *  - BACKUP_MIRROR_DIR=/chemin   → copie vers un autre disque, un NAS monté…
 *  - BACKUP_RCLONE_REMOTE=nom:dossier → copie vers un stockage en ligne avec rclone
 *    (utilisez un « remote » chiffré, type crypt, créé avec `rclone config`).
 *
 * Contenu copié : la base du jour (30 dernières gardées) et les photos, de façon
 * incrémentale (seules les nouvelles sont envoyées ; rien n'est jamais supprimé).
 */
const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const MIRROR_DIR = process.env.BACKUP_MIRROR_DIR ? path.resolve(process.env.BACKUP_MIRROR_DIR) : null;
const RCLONE_REMOTE = process.env.BACKUP_RCLONE_REMOTE || null;
const KEEP_DUMPS = 30;

const configured = () => !!(MIRROR_DIR || RCLONE_REMOTE);
const targetLabel = () => [MIRROR_DIR, RCLONE_REMOTE && `rclone ${RCLONE_REMOTE}`].filter(Boolean).join(' + ');

/** Copie incrémentale : fichiers absents ou de taille différente */
function syncDir(src, dst) {
    if (!fs.existsSync(src)) return 0;
    fs.mkdirSync(dst, { recursive: true });
    let copied = 0;
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        if (entry.name.includes('.tmp-')) continue;
        const s = path.join(src, entry.name);
        const d = path.join(dst, entry.name);
        if (entry.isDirectory()) copied += syncDir(s, d);
        else if (entry.isFile()) {
            const ss = fs.statSync(s);
            let same = false;
            try { same = fs.statSync(d).size === ss.size; } catch (e) { /* absent */ }
            if (!same) {
                fs.copyFileSync(s, `${d}.part`);
                fs.renameSync(`${d}.part`, d);
                copied++;
            }
        }
    }
    return copied;
}

function toDir(dayDir, day) {
    // Vérifie que la destination est bien accessible (disque branché, NAS monté)
    if (!fs.existsSync(MIRROR_DIR)) throw new Error(`Dossier de copie introuvable : ${MIRROR_DIR} (disque débranché ?)`);
    const dbDir = path.join(MIRROR_DIR, 'database');
    fs.mkdirSync(dbDir, { recursive: true });
    for (const f of fs.readdirSync(dayDir).filter(f => f.startsWith('database.'))) {
        const target = path.join(dbDir, `${day}-${f}`);
        fs.copyFileSync(path.join(dayDir, f), `${target}.part`);
        fs.renameSync(`${target}.part`, target);
    }
    const dumps = fs.readdirSync(dbDir).filter(f => /^\d{4}-\d{2}-\d{2}-database\./.test(f)).sort().reverse();
    dumps.slice(KEEP_DUMPS).forEach(f => fs.rmSync(path.join(dbDir, f), { force: true }));
    return syncDir(path.join(dayDir, 'uploads'), path.join(MIRROR_DIR, 'uploads'));
}

function rclone(args) {
    return new Promise((resolve, reject) => {
        const child = spawn('rclone', args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let err = '';
        child.stderr.on('data', d => { err += d; });
        child.on('error', reject);
        child.on('close', code => (code === 0 ? resolve() : reject(new Error(err.trim().split('\n').pop() || `rclone a échoué (${code})`))));
    });
}

async function toRclone(dayDir, day) {
    try { execFileSync('sh', ['-c', 'command -v rclone'], { stdio: 'ignore' }); } catch (e) {
        throw new Error('rclone n\'est pas installé (sudo apt install rclone)');
    }
    const remote = RCLONE_REMOTE.replace(/\/$/, '');
    for (const f of fs.readdirSync(dayDir).filter(f => f.startsWith('database.'))) {
        await rclone(['copyto', path.join(dayDir, f), `${remote}/database/${day}-${f}`]);
    }
    await rclone(['copy', path.join(dayDir, 'uploads'), `${remote}/uploads`]);
    await rclone(['delete', '--min-age', `${KEEP_DUMPS}d`, `${remote}/database`]).catch(() => {});
}

/** Copie la sauvegarde du jour (dossier dayDir) vers chaque destination configurée */
async function mirrorBackup(dayDir, day) {
    if (!configured()) return { configured: false };
    const started = Date.now();
    const result = { configured: true, target: targetLabel(), at: new Date().toISOString() };
    try {
        if (MIRROR_DIR) result.files = toDir(dayDir, day);
        if (RCLONE_REMOTE) await toRclone(dayDir, day);
        result.ok = true;
    } catch (e) {
        result.ok = false;
        result.error = e.message;
    }
    result.seconds = Math.round((Date.now() - started) / 1000);
    return result;
}

module.exports = { mirrorBackup, configured, targetLabel, syncDir };
