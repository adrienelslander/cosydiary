/**
 * Modèle de couple — source de vérité unique : users.couple_id.
 * Le partenaire est « l'autre membre du même couple ». La colonne users.partner_id
 * est seulement tenue à jour pour compatibilité (anciennes versions), jamais lue.
 */
const { randomUUID: uuidv4 } = require('crypto');

const newCode = () => uuidv4().replace(/-/g, '').substring(0, 8).toUpperCase();

/** Autre membre du couple (ou null) */
async function findPartner(db, userId, coupleId) {
    if (!coupleId) return null;
    const [rows] = await db.query(
        'SELECT id, username, email, birthday, bio, avatar_url FROM users WHERE couple_id = ? AND id <> ? ORDER BY id LIMIT 1',
        [coupleId, userId]
    );
    return rows[0] || null;
}

/** Crée un couple vide pour un utilisateur et l'y rattache */
async function giveOwnCouple(db, userId, preferredCode) {
    let code = preferredCode;
    if (code) {
        const [taken] = await db.query('SELECT id FROM couples WHERE couple_code = ?', [code]);
        if (taken.length) code = null;
    }
    if (!code) code = newCode();
    const [r] = await db.query('INSERT INTO couples (couple_code) VALUES (?)', [code]);
    await db.query('UPDATE users SET couple_id = ?, partner_id = NULL WHERE id = ?', [r.insertId, userId]);
    return r.insertId;
}

/**
 * Copie tous les souvenirs d'un couple vers un autre (déliaison : chacun garde sa copie).
 * Les fichiers photo sont partagés (mêmes noms) : ils ne sont supprimés du disque
 * que lorsque plus aucune ligne ne les référence.
 */
async function copyCoupleData(db, fromCoupleId, toCoupleId) {
    const [[couple]] = await db.query('SELECT couple_start_date, yearly_goal FROM couples WHERE id = ?', [fromCoupleId]);
    if (couple) {
        await db.query('UPDATE couples SET couple_start_date = ?, yearly_goal = ? WHERE id = ?',
            [couple.couple_start_date, couple.yearly_goal, toCoupleId]);
    }

    const activityMap = new Map();
    const [acts] = await db.query('SELECT * FROM activities WHERE couple_id = ? AND deleted_at IS NULL', [fromCoupleId]);
    for (const a of acts) {
        const [r] = await db.query(
            `INSERT INTO activities (couple_id, user_id, activite, ressenti, date, heure, lieu, mood, category, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [toCoupleId, a.user_id, a.activite, a.ressenti, a.date, a.heure, a.lieu, a.mood, a.category, a.created_at]
        );
        activityMap.set(a.id, r.insertId);
    }

    await db.query(
        `INSERT INTO photos (couple_id, user_id, filename, original_name, mime_type, size, caption, taken_at,
                             thumb_filename, width, height, is_favorite, activity_id, created_at)
         SELECT ?, user_id, filename, original_name, mime_type, size, caption, taken_at,
                thumb_filename, width, height, is_favorite, NULL, created_at
         FROM photos WHERE couple_id = ? AND deleted_at IS NULL`,
        [toCoupleId, fromCoupleId]
    );
    // Rétablir les liens photo → souvenir dans la copie
    for (const [oldId, newId] of activityMap) {
        await db.query(
            `UPDATE photos dst JOIN photos src ON src.filename = dst.filename AND src.couple_id = ? AND src.activity_id = ?
             SET dst.activity_id = ? WHERE dst.couple_id = ?`,
            [fromCoupleId, oldId, newId, toCoupleId]
        );
    }

    await db.query(
        `INSERT INTO special_dates (couple_id, user_id, title, date, type, recurring, notes, created_at)
         SELECT ?, user_id, title, date, type, recurring, notes, created_at
         FROM special_dates WHERE couple_id = ? AND deleted_at IS NULL`,
        [toCoupleId, fromCoupleId]
    );

    const [wishes] = await db.query('SELECT * FROM wishes WHERE couple_id = ? AND deleted_at IS NULL', [fromCoupleId]);
    for (const w of wishes) {
        await db.query(
            `INSERT INTO wishes (couple_id, user_id, title, notes, category, done, done_at, activity_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [toCoupleId, w.user_id, w.title, w.notes, w.category, w.done, w.done_at, activityMap.get(w.activity_id) || null, w.created_at]
        );
    }

    await db.query(
        `INSERT INTO messages (couple_id, sender_id, receiver_id, content, is_read, hearts, kind, attachment, duration, created_at)
         SELECT ?, sender_id, receiver_id, content, is_read, hearts, kind, attachment, duration, created_at FROM messages WHERE couple_id = ?`,
        [toCoupleId, fromCoupleId]
    );

    // Films et notes de chacun
    const [films] = await db.query('SELECT * FROM films WHERE couple_id = ? AND deleted_at IS NULL', [fromCoupleId]);
    for (const f of films) {
        const [r] = await db.query(
            `INSERT INTO films (couple_id, user_id, title, year, tmdb_id, poster, overview, genres, watched, watched_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [toCoupleId, f.user_id, f.title, f.year, f.tmdb_id, f.poster, f.overview, f.genres, f.watched, f.watched_at, f.created_at]
        );
        await db.query(
            `INSERT INTO film_ratings (film_id, user_id, rating, comment, created_at)
             SELECT ?, user_id, rating, comment, created_at FROM film_ratings WHERE film_id = ?`,
            [r.insertId, f.id]
        );
    }

    await db.query(
        `INSERT IGNORE INTO question_answers (couple_id, day, user_id, question, answer, created_at)
         SELECT ?, day, user_id, question, answer, created_at FROM question_answers WHERE couple_id = ?`,
        [toCoupleId, fromCoupleId]
    );

    await db.query(
        'INSERT INTO moods (couple_id, user_id, mood, created_at) SELECT ?, user_id, mood, created_at FROM moods WHERE couple_id = ?',
        [toCoupleId, fromCoupleId]
    );
}

/** Tables de souvenirs (pour les fusions de couples) */
const COUPLE_TABLES = ['activities', 'messages', 'photos', 'special_dates', 'wishes', 'question_answers', 'films', 'reactions', 'moods', 'chat_arrows'];

module.exports = { newCode, findPartner, giveOwnCouple, copyCoupleData, COUPLE_TABLES };
