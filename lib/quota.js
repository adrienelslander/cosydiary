/**
 * Espace de stockage par couple (photos, vidéos, messages vocaux — corbeille comprise).
 * STORAGE_QUOTA_MB : limite en Mo (5 Go par défaut), 0 = illimité.
 */
const { promisePool } = require('../config/db');

const limitBytes = () => {
    const mb = Number(process.env.STORAGE_QUOTA_MB ?? 5120);
    return Number.isFinite(mb) && mb > 0 ? mb * 1024 * 1024 : 0;
};

async function usage(coupleId) {
    if (!coupleId) return 0;
    const [[p]] = await promisePool.query('SELECT COALESCE(SUM(size), 0) AS n FROM photos WHERE couple_id = ?', [coupleId]);
    const [[v]] = await promisePool.query('SELECT COALESCE(SUM(attachment_size), 0) AS n FROM messages WHERE couple_id = ?', [coupleId]);
    return Number(p.n) + Number(v.n);
}

/** Reste-t-il la place pour `incoming` octets ? */
async function check(coupleId, incoming) {
    const limit = limitBytes();
    const used = await usage(coupleId);
    return { ok: !limit || used + incoming <= limit, used, limit };
}

const fmt = (bytes) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} Go` : `${Math.round(bytes / 1024 ** 2)} Mo`);
const fullMessage = (q) => `Votre espace est plein (${fmt(q.used)} sur ${fmt(q.limit)}). Videz la corbeille ou retirez des vidéos pour en libérer.`;

/** Taille des messages vocaux déjà présents (une fois, au démarrage) */
async function backfillVoiceSizes(uploadDir) {
    const fs = require('fs');
    const path = require('path');
    const [rows] = await promisePool.query("SELECT id, attachment FROM messages WHERE attachment IS NOT NULL AND attachment_size IS NULL LIMIT 5000");
    for (const r of rows) {
        let size = 0;
        try { size = fs.statSync(path.join(uploadDir, 'voice', path.basename(r.attachment))).size; } catch (e) { size = 0; }
        await promisePool.query('UPDATE messages SET attachment_size = ? WHERE id = ?', [size, r.id]);
    }
    return rows.length;
}

module.exports = { usage, check, limitBytes, fullMessage, backfillVoiceSizes };
