const express = require('express');
const router = express.Router();
const { promisePool, localDate } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');

router.use(authenticateToken);

// Résumé pour le tableau de bord
router.get('/', async (req, res) => {
    try {
        const coupleId = req.user.coupleId;
        const empty = { activities: 0, activitiesThisYear: 0, photos: 0, undatedPhotos: 0, messages: 0, unread: 0, memories: [], latestPhotos: [] };
        if (!coupleId) return res.json(empty);

        // "Aujourd'hui" vu par l'appareil (sinon : fuseau de l'application)
        const ref = /^\d{4}-\d{2}-\d{2}$/.test(req.query.today || '') ? req.query.today : localDate(new Date());
        const [y, m, d] = ref.split('-').map(Number);

        const [[counts]] = await promisePool.query(
            `SELECT
                (SELECT COUNT(*) FROM activities WHERE couple_id = ? AND deleted_at IS NULL) AS activities,
                (SELECT COUNT(*) FROM activities WHERE couple_id = ? AND deleted_at IS NULL AND YEAR(date) = ?) AS activitiesThisYear,
                (SELECT COUNT(*) FROM photos WHERE couple_id = ? AND deleted_at IS NULL) AS photos,
                (SELECT COUNT(*) FROM photos WHERE couple_id = ? AND deleted_at IS NULL AND taken_at IS NULL) AS undatedPhotos,
                (SELECT COUNT(*) FROM messages WHERE couple_id = ?) AS messages,
                (SELECT COUNT(*) FROM messages WHERE receiver_id = ? AND couple_id = ? AND is_read = FALSE) AS unread`,
            [coupleId, coupleId, y, coupleId, coupleId, coupleId, req.user.id, coupleId]
        );

        // « Ce jour-là » : souvenirs du même jour les années précédentes
        const [actMemories] = await promisePool.query(
            `SELECT 'activity' AS kind, id, activite AS title, date, lieu, NULL AS filename, NULL AS thumb
             FROM activities
             WHERE couple_id = ? AND deleted_at IS NULL AND MONTH(date) = ? AND DAY(date) = ? AND YEAR(date) < ?
             ORDER BY date DESC LIMIT 6`,
            [coupleId, m, d, y]
        );

        // Photos : la date d'ajout est convertie dans le fuseau de l'application (côté Node)
        const [photos] = await promisePool.query(
            `SELECT id, filename, NULLIF(thumb_filename, '') AS thumb, caption, taken_at, created_at
             FROM photos WHERE couple_id = ? AND deleted_at IS NULL`,
            [coupleId]
        );
        const md = `${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const photoMemories = photos
            .map(p => ({ ...p, date: p.taken_at || localDate(p.created_at) }))
            .filter(p => p.date.slice(5) === md && Number(p.date.slice(0, 4)) < y)
            .sort((a, b) => (a.date < b.date ? 1 : -1))
            .slice(0, 6)
            .map(p => ({ kind: 'photo', id: p.id, title: p.caption, date: p.date, lieu: null, filename: p.filename, thumb: p.thumb }));

        const latestPhotos = [...photos]
            .sort((a, b) => (new Date(b.created_at) - new Date(a.created_at)) || (b.id - a.id))
            .slice(0, 8)
            .map(p => ({ id: p.id, filename: p.filename, thumb: p.thumb, caption: p.caption, display_date: p.taken_at || localDate(p.created_at) }));

        res.json({
            activities: Number(counts.activities),
            activitiesThisYear: Number(counts.activitiesThisYear),
            photos: Number(counts.photos),
            undatedPhotos: Number(counts.undatedPhotos),
            messages: Number(counts.messages),
            unread: Number(counts.unread),
            memories: [...photoMemories, ...actMemories],
            latestPhotos
        });
    } catch (error) {
        console.error('Erreur stats:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

/** Années qui ont des souvenirs, des photos ou des messages (pour la rétrospective) */
router.get('/years', async (req, res) => {
    try {
        const c = req.user.coupleId;
        if (!c) return res.json([]);
        const [rows] = await promisePool.query(
            `SELECT y FROM (
                SELECT YEAR(date) AS y FROM activities WHERE couple_id = ? AND deleted_at IS NULL
                UNION SELECT YEAR(COALESCE(taken_at, created_at)) FROM photos WHERE couple_id = ? AND deleted_at IS NULL
                UNION SELECT YEAR(created_at) FROM messages WHERE couple_id = ?
             ) t WHERE y IS NOT NULL ORDER BY y DESC`,
            [c, c, c]
        );
        res.json(rows.map(r => Number(r.y)));
    } catch (error) {
        console.error('Années :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

/** Rétrospective d'une année : chiffres, lieux, coups de cœur, photos, records */
router.get('/year/:year', async (req, res) => {
    try {
        const c = req.user.coupleId;
        const year = parseInt(req.params.year, 10);
        if (!c || !(year > 1970 && year < 3000)) return res.status(400).json({ error: 'Année invalide.' });
        const q = (sql, params) => promisePool.query(sql, params).then(([r]) => r);

        const acts = await q(
            `SELECT id, activite, ressenti, date, lieu, mood, category FROM activities
             WHERE couple_id = ? AND deleted_at IS NULL AND YEAR(date) = ? ORDER BY date, id`,
            [c, year]
        );
        const photos = await q(
            `SELECT id, filename, NULLIF(thumb_filename, '') AS thumb, caption, taken_at, created_at, is_favorite
             FROM photos WHERE couple_id = ? AND deleted_at IS NULL AND YEAR(COALESCE(taken_at, created_at)) = ?`,
            [c, year]
        );
        const [msg] = await q(
            `SELECT COUNT(*) AS n,
                    COALESCE(SUM(CASE WHEN TRIM(content) IN ('\u2665', '\u2764', '\u2764\ufe0f', '\u2665\ufe0f') THEN hearts ELSE 0 END), 0) AS hearts,
                    COALESCE(MAX(CASE WHEN TRIM(content) IN ('\u2665', '\u2764', '\u2764\ufe0f', '\u2665\ufe0f') THEN hearts ELSE 0 END), 0) AS maxCombo
             FROM messages WHERE couple_id = ? AND YEAR(created_at) = ?`,
            [c, year]
        );
        const perSender = await q(
            `SELECT u.username, COUNT(*) AS n FROM messages m JOIN users u ON u.id = m.sender_id
             WHERE m.couple_id = ? AND YEAR(m.created_at) = ? GROUP BY m.sender_id, u.username ORDER BY n DESC`,
            [c, year]
        );
        const wishesDone = await q(
            `SELECT title FROM wishes WHERE couple_id = ? AND deleted_at IS NULL AND done = 1 AND YEAR(done_at) = ? ORDER BY done_at`,
            [c, year]
        );
        const [qa] = await q('SELECT COUNT(DISTINCT day) AS n FROM question_answers WHERE couple_id = ? AND YEAR(day) = ?', [c, year]);
        // Films vus dans l'année et le mieux noté (moyenne de vos deux notes)
        const filmsSeen = await q(
            `SELECT f.title, f.poster, AVG(r.rating) AS avg FROM films f LEFT JOIN film_ratings r ON r.film_id = f.id
             WHERE f.couple_id = ? AND f.deleted_at IS NULL AND f.watched = 1 AND YEAR(f.watched_at) = ?
             GROUP BY f.id ORDER BY avg DESC`,
            [c, year]
        );
        const [couple] = await q('SELECT couple_start_date FROM couples WHERE id = ?', [c]);

        // Lieux et catégories les plus fréquents
        const tally = (list, key) => {
            const m = new Map();
            for (const a of list) {
                const k = String(a[key] || '').trim();
                if (k) m.set(k, (m.get(k) || 0) + 1);
            }
            return [...m.entries()].sort((x, y) => y[1] - x[1]).map(([name, n]) => ({ name, n }));
        };
        const months = Array(12).fill(0);
        acts.forEach(a => { months[Number(String(a.date).slice(5, 7)) - 1]++; });
        const best = months.indexOf(Math.max(...months));

        // Coup de cœur : meilleure note, puis le texte le plus riche
        const favorite = [...acts].sort((a, b) => (b.mood || 0) - (a.mood || 0) || String(b.ressenti || '').length - String(a.ressenti || '').length)[0] || null;

        // Photos à montrer : favorites d'abord, puis réparties sur l'année
        const fav = photos.filter(p => p.is_favorite);
        const rest = photos.filter(p => !p.is_favorite).sort((a, b) => String(a.taken_at || localDate(a.created_at)).localeCompare(String(b.taken_at || localDate(b.created_at))));
        const step = Math.max(1, Math.floor(rest.length / 9));
        const pick = [...fav, ...rest.filter((_, i) => i % step === 0)].slice(0, 9)
            .map(p => ({ id: p.id, filename: p.filename, thumb: p.thumb, caption: p.caption }));

        // Jours ensemble au 31 décembre (ou aujourd'hui pour l'année en cours)
        let daysTogether = null;
        if (couple?.couple_start_date) {
            const end = Math.min(Date.now(), Date.UTC(year, 11, 31));
            daysTogether = Math.max(0, Math.floor((end - Date.parse(`${String(couple.couple_start_date).slice(0, 10)}T00:00:00Z`)) / 86400000));
        }

        res.json({
            year,
            activities: acts.length,
            months,
            bestMonth: acts.length ? best : null,
            first: acts[0] ? { activite: acts[0].activite, date: acts[0].date, lieu: acts[0].lieu } : null,
            favorite: favorite ? { id: favorite.id, activite: favorite.activite, date: favorite.date, lieu: favorite.lieu, mood: favorite.mood, ressenti: favorite.ressenti } : null,
            places: tally(acts, 'lieu').slice(0, 5),
            placesCount: tally(acts, 'lieu').length,
            categories: tally(acts, 'category').slice(0, 4),
            photos: photos.length,
            favorites: fav.length,
            photoPick: pick,
            messages: Number(msg.n),
            hearts: Number(msg.hearts),
            maxCombo: Number(msg.maxCombo),
            chattiest: perSender[0] && perSender.length > 1 && perSender[0].n !== perSender[1].n ? perSender[0].username : null,
            wishesDone: wishesDone.map(w => w.title),
            questions: Number(qa.n),
            films: filmsSeen.length,
            bestFilm: filmsSeen[0] && filmsSeen[0].avg ? { title: filmsSeen[0].title, poster: filmsSeen[0].poster, avg: Math.round(Number(filmsSeen[0].avg) * 10) / 10 } : null,
            daysTogether
        });
    } catch (error) {
        console.error('Rétrospective :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;
