/**
 * « Nos envies » : la liste des choses à faire ensemble.
 * Une envie réalisée peut devenir automatiquement un souvenir du journal.
 */
const express = require('express');
const router = express.Router();
const { promisePool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const realtime = require('../lib/realtime');

router.use(authenticateToken);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CATEGORIES = ['sortie', 'restaurant', 'voyage', 'maison', 'culture', 'sport', 'nature', 'fete', 'autre'];

function normalize(body) {
    return {
        title: String(body.title || '').trim().substring(0, 255),
        notes: body.notes ? String(body.notes).trim().substring(0, 2000) || null : null,
        category: CATEGORIES.includes(body.category) ? body.category : null
    };
}

router.get('/', async (req, res) => {
    try {
        if (!req.user.coupleId) return res.json([]);
        const [rows] = await promisePool.query(
            `SELECT w.id, w.title, w.notes, w.category, w.done, w.done_at, w.activity_id, w.created_at,
                    w.user_id, u.username AS author_name
             FROM wishes w LEFT JOIN users u ON u.id = w.user_id
             WHERE w.couple_id = ? AND w.deleted_at IS NULL
             ORDER BY w.done ASC, CASE WHEN w.done THEN w.done_at END DESC, w.created_at DESC`,
            [req.user.coupleId]
        );
        res.json(rows.map(r => ({ ...r, done: Boolean(r.done) })));
    } catch (error) {
        console.error('Erreur envies:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.post('/', async (req, res) => {
    try {
        if (!req.user.coupleId) return res.status(400).json({ error: 'Aucun couple associé.' });
        const w = normalize(req.body);
        if (!w.title) return res.status(400).json({ error: 'Décrivez votre envie.' });
        const [r] = await promisePool.query(
            'INSERT INTO wishes (couple_id, user_id, title, notes, category) VALUES (?, ?, ?, ?, ?)',
            [req.user.coupleId, req.user.id, w.title, w.notes, w.category]
        );
        realtime.changed(req.user, 'wishes', {
            pushPayload: { title: `✨ ${req.user.username}`, body: `a une nouvelle envie : ${w.title}`, url: '/app#envies', tag: 'wishes' }
        });
        res.status(201).json({ id: r.insertId, ...w, done: false });
    } catch (error) {
        console.error('Erreur envies:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

async function findOwned(req, res) {
    const [rows] = await promisePool.query('SELECT * FROM wishes WHERE id = ? AND deleted_at IS NULL', [req.params.id]);
    if (!rows.length) {
        res.status(404).json({ error: 'Envie introuvable.' });
        return null;
    }
    if (rows[0].couple_id !== req.user.coupleId) {
        res.status(403).json({ error: 'Non autorisé.' });
        return null;
    }
    return rows[0];
}

router.put('/:id', async (req, res) => {
    try {
        const wish = await findOwned(req, res);
        if (!wish) return;
        const w = normalize({ ...wish, ...req.body });
        if (!w.title) return res.status(400).json({ error: 'Décrivez votre envie.' });
        let { done } = wish;
        let doneAt = wish.done_at;
        if (req.body.done !== undefined) {
            done = Boolean(req.body.done);
            doneAt = done ? (DATE_RE.test(req.body.doneAt || '') ? req.body.doneAt : new Date().toISOString().slice(0, 10)) : null;
        }
        await promisePool.query(
            'UPDATE wishes SET title = ?, notes = ?, category = ?, done = ?, done_at = ? WHERE id = ?',
            [w.title, w.notes, w.category, done, doneAt, wish.id]
        );
        realtime.changed(req.user, 'wishes');
        res.json({ id: wish.id, ...w, done: Boolean(done), done_at: doneAt });
    } catch (error) {
        console.error('Erreur envies:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Marquer comme réalisée et (optionnellement) créer le souvenir correspondant
router.post('/:id/complete', async (req, res) => {
    const conn = await promisePool.getConnection();
    try {
        const wish = await findOwned(req, res);
        if (!wish) return;
        const date = DATE_RE.test(req.body.date || '') ? req.body.date : new Date().toISOString().slice(0, 10);

        await conn.beginTransaction();
        let activityId = wish.activity_id;
        if (req.body.createActivity !== false && !activityId) {
            const [a] = await conn.query(
                'INSERT INTO activities (activite, ressenti, date, category, user_id, couple_id) VALUES (?, ?, ?, ?, ?, ?)',
                [wish.title, wish.notes, date, wish.category, req.user.id, req.user.coupleId]
            );
            activityId = a.insertId;
        }
        await conn.query('UPDATE wishes SET done = TRUE, done_at = ?, activity_id = ? WHERE id = ?', [date, activityId, wish.id]);
        await conn.commit();

        realtime.changed(req.user, 'wishes', {
            pushPayload: { title: '🎉 Envie réalisée !', body: wish.title, url: '/app#envies', tag: 'wishes' }
        });
        if (activityId !== wish.activity_id) realtime.changed(req.user, 'activities');
        res.json({ id: wish.id, done: true, done_at: date, activity_id: activityId });
    } catch (error) {
        await conn.rollback().catch(() => {});
        console.error('Erreur envies:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    } finally {
        conn.release();
    }
});

router.delete('/:id', async (req, res) => {
    try {
        const wish = await findOwned(req, res);
        if (!wish) return;
        await promisePool.query('UPDATE wishes SET deleted_at = NOW(), deleted_by = ? WHERE id = ?', [req.user.id, wish.id]);
        realtime.changed(req.user, 'wishes');
        res.status(204).send();
    } catch (error) {
        console.error('Erreur envies:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;
