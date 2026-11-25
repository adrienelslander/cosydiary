/**
 * Réactions : une par personne sur un message, un souvenir ou une photo.
 * Le cœur peut s'enchaîner (combo) : son compteur grimpe au lieu d'empiler.
 */
const { promisePool } = require('../config/db');

const REACTIONS = ['heart', 'haha', 'wow', 'sad', 'thumb', 'fire'];
const TYPES = { message: 'messages', activity: 'activities', photo: 'photos' };
const MAX_COUNT = 9999;

/** Réactions de plusieurs éléments d'un même type : Map id → [{ userId, reaction, count }] */
async function reactionsFor(type, ids, db = promisePool) {
    const map = new Map();
    if (!ids.length) return map;
    const [rows] = await db.query(
        'SELECT target_id, user_id, reaction, count FROM reactions WHERE target_type = ? AND target_id IN (?) ORDER BY id',
        [type, ids]
    );
    for (const r of rows) {
        if (!map.has(r.target_id)) map.set(r.target_id, []);
        map.get(r.target_id).push({ userId: r.user_id, reaction: r.reaction, count: r.count });
    }
    return map;
}

/** Ajoute `reactions` à chaque ligne (liste vide si aucune) */
async function attachReactions(type, rows, db = promisePool) {
    const map = await reactionsFor(type, rows.map(r => r.id), db);
    rows.forEach(r => { r.reactions = map.get(r.id) || []; });
    return rows;
}

/** L'élément existe-t-il dans ce couple ? (les éléments à la corbeille ne prennent pas de réaction) */
async function targetExists(type, id, coupleId) {
    const table = Object.hasOwn(TYPES, type) ? TYPES[type] : null;
    if (!table) return false;
    const soft = type === 'message' ? '' : ' AND deleted_at IS NULL';
    const [rows] = await promisePool.query(`SELECT id FROM ${table} WHERE id = ? AND couple_id = ?${soft}`, [id, coupleId]);
    return rows.length > 0;
}

async function removeFor(type, ids) {
    if (ids.length) await promisePool.query('DELETE FROM reactions WHERE target_type = ? AND target_id IN (?)', [type, ids]);
}

module.exports = { REACTIONS, TYPES, MAX_COUNT, reactionsFor, attachReactions, targetExists, removeFor };
