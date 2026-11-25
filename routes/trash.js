const express = require('express');
const router = express.Router();
const { promisePool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const realtime = require('../lib/realtime');
const { TYPES, RETENTION_DAYS, destroy } = require('../lib/trash');

router.use(authenticateToken);

const REALTIME_TYPE = { photo: 'photos', activity: 'activities', wish: 'wishes', date: 'dates', film: 'films' };

// Contenu de la corbeille du couple
router.get('/', async (req, res) => {
    try {
        if (!req.user.coupleId) return res.json({ items: [], retentionDays: RETENTION_DAYS });
        const c = req.user.coupleId;
        const q = (sql) => promisePool.query(sql, [c]).then(r => r[0]);
        const [photos, activities, wishes, dates, films] = await Promise.all([
            q(`SELECT 'photo' AS type, p.id, COALESCE(p.caption, '') AS title, p.filename, NULLIF(p.thumb_filename, '') AS thumb,
                      p.deleted_at, u.username AS deleted_by_name
               FROM photos p LEFT JOIN users u ON u.id = p.deleted_by WHERE p.couple_id = ? AND p.deleted_at IS NOT NULL`),
            q(`SELECT 'activity' AS type, a.id, a.activite AS title, NULL AS filename, NULL AS thumb, a.deleted_at, u.username AS deleted_by_name, a.date AS extra
               FROM activities a LEFT JOIN users u ON u.id = a.deleted_by WHERE a.couple_id = ? AND a.deleted_at IS NOT NULL`),
            q(`SELECT 'wish' AS type, w.id, w.title, NULL AS filename, NULL AS thumb, w.deleted_at, u.username AS deleted_by_name
               FROM wishes w LEFT JOIN users u ON u.id = w.deleted_by WHERE w.couple_id = ? AND w.deleted_at IS NOT NULL`),
            q(`SELECT 'date' AS type, d.id, d.title, NULL AS filename, NULL AS thumb, d.deleted_at, u.username AS deleted_by_name, d.date AS extra
               FROM special_dates d LEFT JOIN users u ON u.id = d.deleted_by WHERE d.couple_id = ? AND d.deleted_at IS NOT NULL`),
            q(`SELECT 'film' AS type, f.id, f.title, NULL AS filename, NULL AS thumb, f.deleted_at, u.username AS deleted_by_name
               FROM films f LEFT JOIN users u ON u.id = f.deleted_by WHERE f.couple_id = ? AND f.deleted_at IS NOT NULL`)
        ]);
        const items = [...photos, ...activities, ...wishes, ...dates, ...films]
            .map(i => ({ ...i, purge_at: new Date(new Date(i.deleted_at).getTime() + RETENTION_DAYS * 86400000) }))
            .sort((a, b) => new Date(b.deleted_at) - new Date(a.deleted_at));
        res.json({ items, retentionDays: RETENTION_DAYS });
    } catch (error) {
        console.error('Erreur corbeille:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

async function ownedTrashed(req, res) {
    const table = Object.hasOwn(TYPES, req.params.type) ? TYPES[req.params.type] : null;
    if (!table) {
        res.status(400).json({ error: 'Type inconnu.' });
        return null;
    }
    const [rows] = await promisePool.query(
        `SELECT id FROM \`${table}\` WHERE id = ? AND couple_id = ? AND deleted_at IS NOT NULL`,
        [req.params.id, req.user.coupleId]
    );
    if (!rows.length) {
        res.status(404).json({ error: 'Élément introuvable dans la corbeille.' });
        return null;
    }
    return table;
}

router.post('/:type/:id/restore', async (req, res) => {
    try {
        const table = await ownedTrashed(req, res);
        if (!table) return;
        await promisePool.query(`UPDATE \`${table}\` SET deleted_at = NULL, deleted_by = NULL WHERE id = ?`, [req.params.id]);
        realtime.changed(req.user, REALTIME_TYPE[req.params.type]);
        realtime.changed(req.user, 'trash');
        res.json({ restored: true });
    } catch (error) {
        console.error('Erreur restauration:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.delete('/:type/:id', async (req, res) => {
    try {
        const table = await ownedTrashed(req, res);
        if (!table) return;
        await destroy(req.params.type, Number(req.params.id));
        realtime.changed(req.user, 'trash');
        res.status(204).send();
    } catch (error) {
        console.error('Erreur suppression définitive:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Vider la corbeille
router.delete('/', async (req, res) => {
    try {
        let n = 0;
        for (const [type, table] of Object.entries(TYPES)) {
            const [rows] = await promisePool.query(`SELECT id FROM \`${table}\` WHERE couple_id = ? AND deleted_at IS NOT NULL`, [req.user.coupleId]);
            for (const r of rows) {
                await destroy(type, r.id);
                n++;
            }
        }
        realtime.changed(req.user, 'trash');
        res.json({ deleted: n });
    } catch (error) {
        console.error('Erreur vidage corbeille:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;
