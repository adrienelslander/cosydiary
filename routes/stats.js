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

module.exports = router;
