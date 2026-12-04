/**
 * « Nos films » : les films à regarder ensemble, puis vus et notés.
 * Chacun donne sa propre note (1 à 5 étoiles) et un commentaire facultatif.
 */
const express = require('express');
const path = require('path');
const router = express.Router();
const { promisePool, localDate } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const realtime = require('../lib/realtime');
const tmdb = require('../lib/tmdb');
const { rateLimit } = require('../lib/ratelimit');

router.use(authenticateToken);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const searchLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, message: 'Trop de recherches, patientez un instant.' });

function requireCouple(req, res) {
    if (req.user.coupleId) return true;
    res.status(400).json({ error: 'Aucun couple associé.' });
    return false;
}

async function ownedFilm(req, res) {
    const [rows] = await promisePool.query('SELECT * FROM films WHERE id = ? AND deleted_at IS NULL', [req.params.id]);
    if (!rows.length || rows[0].couple_id !== req.user.coupleId) {
        res.status(404).json({ error: 'Film introuvable.' });
        return null;
    }
    return rows[0];
}

/**
 * Films ajoutés sans affiche (avant la clé TMDB, ou recherche indisponible) :
 * complétés une fois, en arrière-plan, puis l'écran se met à jour tout seul.
 */
const triedPoster = new Set();
let enriching = false;
async function enrichMissingPosters(user, films) {
    if (!tmdb.enabled() || enriching) return;
    const todo = films.filter(f => !f.poster && !triedPoster.has(f.id));
    if (!todo.length) return;
    enriching = true;
    let changed = 0;
    try {
        for (const f of todo) {
            triedPoster.add(f.id);
            try {
                const m = await tmdb.bestMatch(f.title, f.year);
                if (!m || !m.posterPath) continue;
                const d = await tmdb.details(m.tmdbId);
                const poster = await tmdb.savePoster(d.posterPath);
                if (!poster) continue;
                await promisePool.query(
                    'UPDATE films SET tmdb_id = ?, poster = ?, year = COALESCE(year, ?), overview = COALESCE(overview, ?), genres = COALESCE(genres, ?) WHERE id = ? AND poster IS NULL',
                    [d.tmdbId, poster, d.year, d.overview, d.genres, f.id]
                );
                changed++;
            } catch (e) { /* on réessaiera au prochain démarrage */ }
        }
    } finally {
        enriching = false;
    }
    if (changed) realtime.changed(user, 'films');
}

/** Liste avec les notes de chacun */
router.get('/', async (req, res) => {
    try {
        if (!req.user.coupleId) return res.json({ films: [], tmdb: tmdb.enabled() });
        const [films] = await promisePool.query(
            `SELECT f.id, f.title, f.year, f.tmdb_id, f.poster, f.overview, f.genres, f.watched, f.watched_at, f.created_at,
                    f.user_id, u.username AS author_name
             FROM films f LEFT JOIN users u ON u.id = f.user_id
             WHERE f.couple_id = ? AND f.deleted_at IS NULL
             ORDER BY f.watched ASC, CASE WHEN f.watched THEN f.watched_at END DESC, f.created_at DESC`,
            [req.user.coupleId]
        );
        const ids = films.map(f => f.id);
        const [ratings] = ids.length ? await promisePool.query(
            `SELECT r.film_id, r.user_id, r.rating, r.comment, r.updated_at, u.username
             FROM film_ratings r JOIN users u ON u.id = r.user_id WHERE r.film_id IN (?)`,
            [ids]
        ) : [[]];
        enrichMissingPosters({ ...req.user, socketId: null }, films).catch(() => {});
        res.json({
            tmdb: tmdb.enabled(),
            films: films.map(f => ({
                ...f,
                watched: Boolean(f.watched),
                ratings: ratings.filter(r => r.film_id === f.id).map(r => ({ userId: r.user_id, name: r.username, rating: r.rating, comment: r.comment, at: r.updated_at }))
            }))
        });
    } catch (error) {
        console.error('Films :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

/** Recherche TMDB (affiches servies ensuite par /api/films/thumb) */
router.get('/search', searchLimiter, async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 100);
    if (!tmdb.enabled()) return res.json({ enabled: false, results: [] });
    if (q.length < 2) return res.json({ enabled: true, results: [] });
    try {
        res.json({ enabled: true, results: await tmdb.search(q) });
    } catch (e) {
        console.warn('TMDB :', e.message);
        res.json({ enabled: true, results: [], error: 'Recherche indisponible pour le moment : ajoutez le titre à la main.' });
    }
});

/** Petite affiche pour les résultats de recherche (téléchargée et mise en cache par le serveur) */
router.get('/thumb/:file', async (req, res) => {
    try {
        if (!tmdb.FILE_RE.test(req.params.file)) return res.status(400).end();
        const rel = await tmdb.savePoster(`/${req.params.file}`, 'w92');
        res.setHeader('Cache-Control', 'private, max-age=2592000');
        res.sendFile(path.join(tmdb.POSTER_DIR, path.basename(rel)));
    } catch (e) {
        res.status(404).end();
    }
});

router.post('/', async (req, res) => {
    try {
        if (!requireCouple(req, res)) return;
        let title = String(req.body.title || '').trim().slice(0, 255);
        let year = Number(req.body.year) || null;
        let overview = null;
        let genres = null;
        let poster = null;
        let tmdbId = Number(req.body.tmdbId) || null;
        let guessed = false;
        // Titre tapé sans choisir dans la liste : on cherche le film le plus probable
        if (!tmdbId && title && tmdb.enabled()) {
            const m = await tmdb.bestMatch(title, year).catch(() => null);
            if (m) { tmdbId = m.tmdbId; guessed = true; }
        }
        if (tmdbId && tmdb.enabled()) {
            try {
                const d = await tmdb.details(tmdbId);
                title = d.title || title;
                year = d.year || year;
                overview = d.overview;
                genres = d.genres;
                poster = await tmdb.savePoster(d.posterPath).catch(() => null);
            } catch (e) { console.warn('TMDB (détails) :', e.message); }
        }
        if (!title) return res.status(400).json({ error: 'Indiquez le titre du film.' });
        if (year && (year < 1880 || year > 2100)) year = null;
        if (guessed && !poster) tmdbId = null; // rien de fiable trouvé : on garde le titre tel quel
        const [dup] = await promisePool.query(
            'SELECT id FROM films WHERE couple_id = ? AND deleted_at IS NULL AND (tmdb_id = ? OR LOWER(title) = LOWER(?)) LIMIT 1',
            [req.user.coupleId, tmdbId || -1, title]
        );
        if (dup.length) return res.status(409).json({ error: 'Ce film est déjà dans votre liste.' });
        const [r] = await promisePool.query(
            'INSERT INTO films (couple_id, user_id, title, year, tmdb_id, poster, overview, genres) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [req.user.coupleId, req.user.id, title, year, tmdbId, poster, overview, genres]
        );
        realtime.changed(req.user, 'films', {
            pushPayload: { title: req.user.username, body: `a ajouté un film à regarder : ${title}`, url: '/app#films', tag: 'films' }
        });
        res.status(201).json({ id: r.insertId, title, year, poster });
    } catch (error) {
        console.error('Films :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

/** Fiche d'un film : infos enregistrées + détails TMDB (durée, réalisation, distribution) si disponibles */
router.get('/:id/details', async (req, res) => {
    try {
        const f = await ownedFilm(req, res);
        if (!f) return;
        let more = null;
        if (f.tmdb_id && tmdb.enabled()) {
            more = await tmdb.fullDetails(f.tmdb_id).catch((e) => { console.warn('TMDB (fiche) :', e.message); return null; });
            // Résumé ou genres manquants (film ajouté avant la clé TMDB) : complétés une fois pour toutes
            if (more && ((!f.overview && more.overview) || (!f.genres && more.genres))) {
                await promisePool.query('UPDATE films SET overview = COALESCE(overview, ?), genres = COALESCE(genres, ?) WHERE id = ?', [more.overview, more.genres, f.id]);
            }
        }
        const overview = more?.overview && (!f.overview || more.overview.length > f.overview.length) ? more.overview : f.overview;
        res.json({ details: more, overview: overview || null, genres: f.genres || more?.genres || null });
    } catch (error) {
        console.error('Films :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

/** Marquer vu (avec la date) ou remettre « à voir » */
router.post('/:id/watched', async (req, res) => {
    try {
        const f = await ownedFilm(req, res);
        if (!f) return;
        const watched = req.body.watched !== false;
        const date = DATE_RE.test(req.body.date || '') ? req.body.date : localDate(new Date());
        await promisePool.query('UPDATE films SET watched = ?, watched_at = ? WHERE id = ?', [watched ? 1 : 0, watched ? date : null, f.id]);
        realtime.changed(req.user, 'films', watched && !f.watched ? {
            pushPayload: { title: req.user.username, body: `a vu « ${f.title} » : donnez votre note !`, url: '/app#films', tag: 'films' }
        } : {});
        res.json({ success: true });
    } catch (error) {
        console.error('Films :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

/** Ma note (1 à 5) et mon commentaire */
router.put('/:id/rating', async (req, res) => {
    try {
        const f = await ownedFilm(req, res);
        if (!f) return;
        const rating = Math.round(Number(req.body.rating));
        if (!(rating >= 1 && rating <= 5)) return res.status(400).json({ error: 'Choisissez une note de 1 à 5 étoiles.' });
        const comment = req.body.comment ? String(req.body.comment).trim().slice(0, 2000) || null : null;
        await promisePool.query(
            `INSERT INTO film_ratings (film_id, user_id, rating, comment) VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE rating = VALUES(rating), comment = VALUES(comment)`,
            [f.id, req.user.id, rating, comment]
        );
        realtime.changed(req.user, 'films');
        res.json({ success: true });
    } catch (error) {
        console.error('Films :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.put('/:id', async (req, res) => {
    try {
        const f = await ownedFilm(req, res);
        if (!f) return;
        const title = String(req.body.title || '').trim().slice(0, 255);
        if (!title) return res.status(400).json({ error: 'Indiquez le titre du film.' });
        const year = Number(req.body.year) || null;
        await promisePool.query('UPDATE films SET title = ?, year = ? WHERE id = ?', [title, year && year >= 1880 && year <= 2100 ? year : null, f.id]);
        realtime.changed(req.user, 'films');
        res.json({ success: true });
    } catch (error) {
        console.error('Films :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

/** Mise à la corbeille (restaurable 30 jours) */
router.delete('/:id', async (req, res) => {
    try {
        const f = await ownedFilm(req, res);
        if (!f) return;
        await promisePool.query('UPDATE films SET deleted_at = NOW(), deleted_by = ? WHERE id = ?', [req.user.id, f.id]);
        realtime.changed(req.user, 'films');
        realtime.changed(req.user, 'trash');
        res.status(204).send();
    } catch (error) {
        console.error('Films :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;
