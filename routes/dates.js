const express = require('express');
const router = express.Router();
const { promisePool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const realtime = require('../lib/realtime');

router.use(authenticateToken);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TYPES = ['birthday', 'anniversary', 'custom'];

function normalize(body) {
    return {
        title: String(body.title || '').trim().substring(0, 255),
        date: DATE_RE.test(body.date || '') ? body.date : null,
        type: TYPES.includes(body.type) ? body.type : 'custom',
        recurring: body.recurring === undefined ? true : Boolean(body.recurring),
        notes: body.notes ? String(body.notes).substring(0, 2000) : null
    };
}

// Dates importantes du couple
router.get('/', async (req, res) => {
    try {
        if (!req.user.coupleId) return res.json([]);
        const [rows] = await promisePool.query(
            `SELECT d.id, d.title, d.date, d.type, d.recurring, d.notes, d.user_id, u.username AS author_name
             FROM special_dates d LEFT JOIN users u ON u.id = d.user_id
             WHERE d.couple_id = ? AND d.deleted_at IS NULL
             ORDER BY MONTH(d.date), DAY(d.date)`,
            [req.user.coupleId]
        );
        res.json(rows.map(r => ({ ...r, recurring: Boolean(r.recurring) })));
    } catch (error) {
        console.error('Erreur lors de la récupération des dates:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.post('/', async (req, res) => {
    try {
        if (!req.user.coupleId) return res.status(400).json({ error: 'Aucun couple associé.' });
        const d = normalize(req.body);
        if (!d.title || !d.date) return res.status(400).json({ error: 'Titre et date requis.' });

        const [r] = await promisePool.query(
            'INSERT INTO special_dates (couple_id, user_id, title, date, type, recurring, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [req.user.coupleId, req.user.id, d.title, d.date, d.type, d.recurring, d.notes]
        );
        realtime.changed(req.user, 'dates');
        res.status(201).json({ id: r.insertId, ...d });
    } catch (error) {
        console.error('Erreur lors de l\'ajout de la date:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

async function owned(req, res) {
    const [rows] = await promisePool.query('SELECT couple_id FROM special_dates WHERE id = ? AND deleted_at IS NULL', [req.params.id]);
    if (!rows.length) {
        res.status(404).json({ error: 'Date introuvable.' });
        return false;
    }
    if (rows[0].couple_id !== req.user.coupleId) {
        res.status(403).json({ error: 'Non autorisé.' });
        return false;
    }
    return true;
}

router.put('/:id', async (req, res) => {
    try {
        if (!(await owned(req, res))) return;
        const d = normalize(req.body);
        if (!d.title || !d.date) return res.status(400).json({ error: 'Titre et date requis.' });
        await promisePool.query(
            'UPDATE special_dates SET title = ?, date = ?, type = ?, recurring = ?, notes = ? WHERE id = ?',
            [d.title, d.date, d.type, d.recurring, d.notes, req.params.id]
        );
        realtime.changed(req.user, 'dates');
        res.json({ id: Number(req.params.id), ...d });
    } catch (error) {
        console.error('Erreur lors de la modification de la date:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.delete('/:id', async (req, res) => {
    try {
        if (!(await owned(req, res))) return;
        await promisePool.query('UPDATE special_dates SET deleted_at = NOW(), deleted_by = ? WHERE id = ?', [req.user.id, req.params.id]);
        realtime.changed(req.user, 'dates');
        res.status(204).send();
    } catch (error) {
        console.error('Erreur lors de la suppression de la date:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;
