const express = require('express');
const router = express.Router();
const { attachReactions } = require('../lib/reactions');
const { promisePool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const realtime = require('../lib/realtime');
const geocode = require('../lib/geocode');

router.use(authenticateToken);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}(:\d{2})?$/;
const CATEGORIES = ['sortie', 'restaurant', 'voyage', 'maison', 'culture', 'sport', 'nature', 'fete', 'autre'];

function normalize(body) {
    const activite = String(body.activite || '').trim().substring(0, 255);
    const ressenti = body.ressenti ? String(body.ressenti).substring(0, 5000) : null;
    const date = DATE_RE.test(body.date || '') ? body.date : null;
    const heure = TIME_RE.test(body.heure || '') ? body.heure : null;
    const lieu = body.lieu ? String(body.lieu).trim().substring(0, 255) || null : null;
    let mood = parseInt(body.mood, 10);
    mood = mood >= 1 && mood <= 5 ? mood : null;
    const category = CATEGORIES.includes(body.category) ? body.category : null;
    return { activite, ressenti, date, heure, lieu, mood, category };
}

function requireCouple(req, res) {
    if (!req.user.coupleId) {
        res.status(400).json({ error: 'Votre compte n\'est rattaché à aucun couple.' });
        return false;
    }
    return true;
}

// Liste des activités du couple (avec le prénom de l'auteur)
// Carte : souvenirs dont le lieu a des coordonnées connues
router.get('/map', async (req, res) => {
    try {
        if (!req.user.coupleId) return res.json({ points: [], pending: 0, enabled: geocode.enabled() });
        const [rows] = await promisePool.query(
            `SELECT id, activite, date, lieu, mood, category FROM activities
             WHERE couple_id = ? AND deleted_at IS NULL AND lieu IS NOT NULL AND lieu <> '' ORDER BY date DESC`,
            [req.user.coupleId]
        );
        const { coords, pending } = await geocode.resolve(rows.map(r => r.lieu));
        const points = rows.filter(r => coords.has(geocode.keyOf(r.lieu))).map(r => ({ ...r, ...coords.get(geocode.keyOf(r.lieu)) }));
        res.json({ points, pending, withPlace: rows.length, enabled: geocode.enabled() });
    } catch (error) {
        console.error('Carte :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.get('/', async (req, res) => {
    try {
        if (!req.user.coupleId) return res.json([]);

        let query = `SELECT a.*, u.username AS author_name
                     FROM activities a LEFT JOIN users u ON u.id = a.user_id
                     WHERE a.couple_id = ? AND a.deleted_at IS NULL`;
        const params = [req.user.coupleId];

        if (req.query.title) {
            query += ' AND LOWER(a.activite) LIKE ?';
            params.push(`%${String(req.query.title).toLowerCase()}%`);
        }

        query += ' ORDER BY a.date DESC, a.heure DESC, a.id DESC';
        const [results] = await promisePool.query(query, params);

        // Photos rattachées à chaque souvenir
        const [photos] = await promisePool.query(
            `SELECT id, activity_id, filename, NULLIF(thumb_filename, '') AS thumb, caption
             FROM photos WHERE couple_id = ? AND activity_id IS NOT NULL AND deleted_at IS NULL
             ORDER BY COALESCE(taken_at, DATE(created_at)), id`,
            [req.user.coupleId]
        );
        const byActivity = new Map();
        for (const p of photos) {
            if (!byActivity.has(p.activity_id)) byActivity.set(p.activity_id, []);
            byActivity.get(p.activity_id).push({ id: p.id, filename: p.filename, thumb: p.thumb, caption: p.caption });
        }
        const list = results.map(a => ({ ...a, photos: byActivity.get(a.id) || [] }));
        res.json(await attachReactions('activity', list));
    } catch (error) {
        console.error('Erreur lors de la récupération des activités:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.get('/count', async (req, res) => {
    try {
        if (!req.user.coupleId) return res.json({ count: 0 });
        const [results] = await promisePool.query(
            'SELECT COUNT(*) AS count FROM activities WHERE couple_id = ? AND deleted_at IS NULL',
            [req.user.coupleId]
        );
        res.json(results[0]);
    } catch (error) {
        console.error('Erreur lors du comptage des activités:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.post('/', async (req, res) => {
    try {
        if (!requireCouple(req, res)) return;
        const a = normalize(req.body);
        if (!a.activite || !a.date) {
            return res.status(400).json({ error: 'Le titre et la date sont obligatoires.' });
        }

        const [result] = await promisePool.query(
            `INSERT INTO activities (activite, ressenti, date, heure, lieu, mood, category, user_id, couple_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [a.activite, a.ressenti, a.date, a.heure, a.lieu, a.mood, a.category, req.user.id, req.user.coupleId]
        );

        if (a.lieu) geocode.enqueue(a.lieu);
        realtime.changed(req.user, 'activities', {
            pushPayload: { title: req.user.username, body: `a ajouté un souvenir : ${a.activite}`, url: '/app#journal', tag: 'activities' }
        });
        res.status(201).json({ id: result.insertId, ...a, user_id: req.user.id, couple_id: req.user.coupleId, author_name: req.user.username, photos: [] });
    } catch (error) {
        console.error('Erreur lors de l\'ajout de l\'activité:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

async function findOwned(req, res) {
    const [rows] = await promisePool.query('SELECT couple_id FROM activities WHERE id = ? AND deleted_at IS NULL', [req.params.id]);
    if (rows.length === 0) {
        res.status(404).json({ error: 'Activité non trouvée.' });
        return false;
    }
    if (!req.user.coupleId || rows[0].couple_id !== req.user.coupleId) {
        res.status(403).json({ error: 'Non autorisé.' });
        return false;
    }
    return true;
}

router.put('/:id', async (req, res) => {
    try {
        if (!(await findOwned(req, res))) return;
        const a = normalize(req.body);
        if (!a.activite || !a.date) {
            return res.status(400).json({ error: 'Le titre et la date sont obligatoires.' });
        }

        await promisePool.query(
            'UPDATE activities SET activite = ?, ressenti = ?, date = ?, heure = ?, lieu = ?, mood = ?, category = ? WHERE id = ?',
            [a.activite, a.ressenti, a.date, a.heure, a.lieu, a.mood, a.category, req.params.id]
        );
        if (a.lieu) geocode.enqueue(a.lieu);
        realtime.changed(req.user, 'activities');
        res.json({ id: Number(req.params.id), ...a });
    } catch (error) {
        console.error('Erreur lors de la modification de l\'activité:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.delete('/:id', async (req, res) => {
    try {
        if (!(await findOwned(req, res))) return;
        // Corbeille : restaurable pendant 30 jours (les liens avec les photos sont conservés)
        await promisePool.query('UPDATE activities SET deleted_at = NOW(), deleted_by = ? WHERE id = ?', [req.user.id, req.params.id]);
        realtime.changed(req.user, 'activities');
        res.status(204).send();
    } catch (error) {
        console.error('Erreur lors de la suppression de l\'activité:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;
