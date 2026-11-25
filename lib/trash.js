/**
 * Corbeille : les éléments supprimés restent restaurables pendant 30 jours,
 * puis sont effacés définitivement (avec leurs fichiers, s'ils ne servent plus).
 */
const { promisePool } = require('../config/db');
const images = require('./images');

const RETENTION_DAYS = 30;
const TYPES = {
    photo: 'photos',
    activity: 'activities',
    wish: 'wishes',
    date: 'special_dates',
    film: 'films'
};

/** Effacement définitif d'un élément (déjà dans la corbeille) */
async function destroy(type, id) {
    const table = Object.hasOwn(TYPES, type) ? TYPES[type] : null;
    if (!table) throw new Error('Type inconnu');
    if (type === 'photo' || type === 'activity') {
        await promisePool.query('DELETE FROM reactions WHERE target_type = ? AND target_id = ?', [type, id]);
    }
    if (type === 'photo') {
        const [rows] = await promisePool.query('SELECT filename, thumb_filename FROM photos WHERE id = ?', [id]);
        await promisePool.query('DELETE FROM photos WHERE id = ?', [id]);
        if (rows[0]) await images.removePhotoFiles(rows[0].filename, rows[0].thumb_filename);
        return;
    }
    if (type === 'activity') {
        await promisePool.query('UPDATE photos SET activity_id = NULL WHERE activity_id = ?', [id]);
        await promisePool.query('UPDATE wishes SET activity_id = NULL WHERE activity_id = ?', [id]);
    }
    await promisePool.query(`DELETE FROM \`${table}\` WHERE id = ?`, [id]);
}

/** Purge automatique : tout ce qui est dans la corbeille depuis plus de 30 jours */
async function purgeExpired() {
    let n = 0;
    for (const [type, table] of Object.entries(TYPES)) {
        const [rows] = await promisePool.query(
            `SELECT id FROM \`${table}\` WHERE deleted_at IS NOT NULL AND deleted_at < NOW() - INTERVAL ${RETENTION_DAYS} DAY`
        );
        for (const r of rows) {
            await destroy(type, r.id);
            n++;
        }
    }
    if (n) console.log(`🗑  Corbeille : ${n} élément(s) de plus de ${RETENTION_DAYS} jours effacé(s)`);
    return n;
}

module.exports = { TYPES, RETENTION_DAYS, destroy, purgeExpired };
