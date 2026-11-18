const express = require('express');
const router = express.Router();
const { promisePool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');

router.use(authenticateToken);

// Résumé pour le tableau de bord
router.get('/', async (req, res) => {
    try {
        const coupleId = req.user.coupleId;
        const empty = { activities: 0, activitiesThisYear: 0, photos: 0, messages: 0, unread: 0, memories: [], latestPhotos: [] };
        if (!coupleId) return res.json(empty);

        const year = new Date().getFullYear();
        // "Aujourd'hui" côté client (évite les écarts de fuseau horaire du serveur)
        const today = /^\d{4}-\d{2}-\d{2}$/.test(req.query.today || '') ? req.query.today : null;

        const [[counts]] = await promisePool.query(
            `SELECT
                (SELECT COUNT(*) FROM activities WHERE couple_id = ?) AS activities,
                (SELECT COUNT(*) FROM activities WHERE couple_id = ? AND YEAR(date) = ?) AS activitiesThisYear,
                (SELECT COUNT(*) FROM photos WHERE couple_id = ?) AS photos,
                (SELECT COUNT(*) FROM messages WHERE couple_id = ?) AS messages,
                (SELECT COUNT(*) FROM messages WHERE receiver_id = ? AND is_read = FALSE) AS unread`,
            [coupleId, coupleId, year, coupleId, coupleId, req.user.id]
        );

        // "Ce jour-là" : souvenirs du même jour les années précédentes
        const ref = today || new Date().toISOString().slice(0, 10);
        const [y, m, d] = ref.split('-').map(Number);

        const [actMemories] = await promisePool.query(
            `SELECT 'activity' AS kind, id, activite AS title, date, lieu, NULL AS filename
             FROM activities
             WHERE couple_id = ? AND MONTH(date) = ? AND DAY(date) = ? AND YEAR(date) < ?
             ORDER BY date DESC LIMIT 6`,
            [coupleId, m, d, y]
        );
        const [photoMemories] = await promisePool.query(
            `SELECT 'photo' AS kind, id, caption AS title, DATE_FORMAT(COALESCE(taken_at, DATE(created_at)), '%Y-%m-%d') AS date,
                    NULL AS lieu, filename
             FROM photos
             WHERE couple_id = ? AND MONTH(COALESCE(taken_at, created_at)) = ? AND DAY(COALESCE(taken_at, created_at)) = ?
               AND YEAR(COALESCE(taken_at, created_at)) < ?
             ORDER BY date DESC LIMIT 6`,
            [coupleId, m, d, y]
        );

        const [latestPhotos] = await promisePool.query(
            `SELECT id, filename, caption, DATE_FORMAT(COALESCE(taken_at, DATE(created_at)), '%Y-%m-%d') AS display_date
             FROM photos WHERE couple_id = ?
             ORDER BY created_at DESC, id DESC LIMIT 8`,
            [coupleId]
        );

        res.json({
            activities: Number(counts.activities),
            activitiesThisYear: Number(counts.activitiesThisYear),
            photos: Number(counts.photos),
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
