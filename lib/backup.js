/**
 * Sauvegardes automatiques quotidiennes (base de données + photos).
 *
 *  - Dossier : BACKUP_DIR (défaut : ~/cosydiary-backups/auto), un sous-dossier par jour.
 *  - Base : mysqldump compressé ; si mysqldump est absent, export JSON complet (secours).
 *  - Photos : instantané par liens physiques (quasi gratuit en place disque, et une photo
 *    supprimée ensuite reste présente dans la sauvegarde).
 *  - Rotation : les 14 derniers jours + 1 sauvegarde par mois pendant 12 mois.
 *  - Heure : BACKUP_HOUR (défaut 3 h, fuseau de l'application).
 *
 * Copie externe automatique (autre disque, NAS, stockage en ligne) : voir lib/mirror.js.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');
const { pipeline } = require('stream/promises');
const { promisePool, localDate } = require('../config/db');
const { UPLOAD_DIR } = require('./images');
const mirror = require('./mirror');
const { alertAdmin } = require('./alerts');

const BACKUP_ROOT = path.resolve(process.env.BACKUP_DIR || path.join(os.homedir(), 'cosydiary-backups', 'auto'));
const KEEP_DAYS = Number(process.env.BACKUP_KEEP_DAYS || 14);
const KEEP_MONTHS = 12;
const HOUR = Number(process.env.BACKUP_HOUR || 3);
let running = false;

async function saveStatus(status) {
    await promisePool.query(
        "INSERT INTO app_settings (name, value) VALUES ('last_backup', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)",
        [JSON.stringify(status)]
    ).catch(() => {});
}

async function getStatus() {
    const [rows] = await promisePool.query("SELECT value FROM app_settings WHERE name = 'last_backup'");
    try { return rows[0] ? JSON.parse(rows[0].value) : null; } catch (e) { return null; }
}

function dumpWithMysqldump(file) {
    return new Promise((resolve, reject) => {
        const bin = ['mariadb-dump', 'mysqldump'].find(b => {
            try { require('child_process').execFileSync('sh', ['-c', `command -v ${b}`], { stdio: 'ignore' }); return true; } catch (e) { return false; }
        });
        if (!bin) return reject(Object.assign(new Error('mysqldump introuvable'), { code: 'NODUMP' }));
        const args = [
            '-h', process.env.DB_HOST || 'localhost',
            '-P', String(process.env.DB_PORT || 3306),
            '-u', process.env.DB_USER || 'cosyuser',
            '--single-transaction', '--routines', '--default-character-set=utf8mb4',
            process.env.DB_NAME || 'CosyDiary'
        ];
        const child = spawn(bin, args, { env: { ...process.env, MYSQL_PWD: process.env.DB_PASSWORD || '' } });
        let stderr = '';
        child.stderr.on('data', d => { stderr += d; });
        const out = fs.createWriteStream(file);
        pipeline(child.stdout, zlib.createGzip(), out).catch(reject);
        child.on('error', reject);
        child.on('close', (code) => {
            if (code === 0) out.on('close', resolve);
            else reject(new Error(stderr.trim() || `mysqldump a échoué (${code})`));
        });
    });
}

/** Secours sans mysqldump : toutes les tables en JSON compressé */
async function dumpAsJson(file) {
    const [tables] = await promisePool.query('SHOW TABLES');
    const data = { exported_at: new Date().toISOString(), tables: {} };
    for (const t of tables.map(r => Object.values(r)[0])) {
        if (t === 'app_settings') continue; // contient des secrets
        const [rows] = await promisePool.query(`SELECT * FROM \`${t}\``);
        data.tables[t] = rows;
    }
    await fs.promises.writeFile(file, zlib.gzipSync(JSON.stringify(data)));
}

function snapshotDir(src, dst) {
    if (!fs.existsSync(src)) return 0;
    fs.mkdirSync(dst, { recursive: true });
    let n = 0;
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, entry.name);
        const d = path.join(dst, entry.name);
        if (entry.isDirectory()) n += snapshotDir(s, d);
        else if (entry.isFile() && !entry.name.includes('.tmp-')) {
            try { fs.linkSync(s, d); } catch (e) { fs.copyFileSync(s, d); }
            n++;
        }
    }
    return n;
}

function rotate() {
    if (!fs.existsSync(BACKUP_ROOT)) return;
    const days = fs.readdirSync(BACKUP_ROOT).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse();
    const recent = new Set(days.slice(0, KEEP_DAYS));
    const oldestOfMonth = new Map();
    for (const d of days) oldestOfMonth.set(d.slice(0, 7), d); // tri décroissant → la dernière vue est la plus ancienne
    const months = [...oldestOfMonth.keys()].sort().reverse().slice(0, KEEP_MONTHS);
    const monthly = new Set(months.map(m => oldestOfMonth.get(m)));
    for (const d of days) {
        if (!recent.has(d) && !monthly.has(d)) fs.rmSync(path.join(BACKUP_ROOT, d), { recursive: true, force: true });
    }
}

async function runBackup({ force = false } = {}) {
    if (running) return null;
    running = true;
    const day = localDate(new Date());
    const dir = path.join(BACKUP_ROOT, day);
    const started = Date.now();
    try {
        if (!force && fs.existsSync(path.join(dir, 'ok'))) return getStatus();
        fs.mkdirSync(dir, { recursive: true });
        let method = 'mysqldump';
        try {
            await dumpWithMysqldump(path.join(dir, 'database.sql.gz'));
        } catch (e) {
            if (e.code !== 'NODUMP') console.warn('Sauvegarde : mysqldump a échoué, export JSON de secours :', e.message);
            fs.rmSync(path.join(dir, 'database.sql.gz'), { force: true });
            method = 'json';
            await dumpAsJson(path.join(dir, 'database.json.gz'));
        }
        const files = snapshotDir(UPLOAD_DIR, path.join(dir, 'uploads'));
        fs.writeFileSync(path.join(dir, 'ok'), new Date().toISOString());
        rotate();
        const status = { ok: true, at: new Date().toISOString(), day, method, photos: files, dir: BACKUP_ROOT, seconds: Math.round((Date.now() - started) / 1000) };
        // Copie externe (autre disque / stockage en ligne)
        status.mirror = await mirror.mirrorBackup(dir, day);
        await saveStatus(status);
        console.log(`💾 Sauvegarde du ${day} terminée (${method}, ${files} fichiers photo)`);
        if (status.mirror.configured && !status.mirror.ok) {
            console.error('❌ Copie externe échouée :', status.mirror.error);
            alertAdmin('mirror', 'copie externe des sauvegardes impossible', `La sauvegarde du ${day} est faite, mais sa copie vers ${status.mirror.target} a échoué : ${status.mirror.error}`).catch(() => {});
        }
        return status;
    } catch (error) {
        console.error('❌ Sauvegarde échouée :', error.message);
        const status = { ok: false, at: new Date().toISOString(), day, error: error.message, dir: BACKUP_ROOT };
        await saveStatus(status);
        alertAdmin('backup', 'sauvegarde échouée', `La sauvegarde automatique du ${day} a échoué : ${error.message}`).catch(() => {});
        return status;
    } finally {
        running = false;
    }
}

function start() {
    if (process.env.BACKUP_DISABLED === 'true') {
        console.warn('⚠️  Sauvegardes automatiques désactivées (BACKUP_DISABLED=true)');
        return;
    }
    const tick = async () => {
        const last = await getStatus().catch(() => null);
        if (last?.ok && last.day === localDate(new Date())) return; // déjà faite aujourd'hui
        // À l'heure prévue, ou tout de suite si la dernière sauvegarde réussie date de plus de 26 h
        const stale = !last?.ok || Date.now() - new Date(last.at).getTime() > 26 * 3600 * 1000;
        if (new Date().getHours() >= HOUR || stale) await runBackup();
    };
    setTimeout(() => tick().catch(() => {}), 2 * 60 * 1000).unref();
    setInterval(() => tick().catch(() => {}), 30 * 60 * 1000).unref();
}

module.exports = { start, runBackup, getStatus, BACKUP_ROOT };
