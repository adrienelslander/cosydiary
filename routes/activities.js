const express = require('express');
const router = express.Router();
const { promisePool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');

// Toutes les routes sont protégées
router.use(authenticateToken);

// Obtenir toutes les activités du couple
router.get('/', async (req, res) => {
    try {
        const { title } = req.query;
        const coupleId = req.user.coupleId;

        // Vérifier que l'utilisateur appartient à un couple
        if (!coupleId) {
            return res.json([]);
        }

        let query = 'SELECT * FROM activities WHERE couple_id = ?';
        const queryParams = [coupleId];

        if (title) {
            query += ' AND LOWER(activite) LIKE ?';
            queryParams.push(`%${title.toLowerCase()}%`);
        }

        query += ' ORDER BY date DESC, heure DESC';

        const [results] = await promisePool.query(query, queryParams);
        res.json(results);

    } catch (error) {
        console.error('Erreur lors de la récupération des activités:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Compter les activités
router.get('/count', async (req, res) => {
    try {
        const coupleId = req.user.coupleId;

        if (!coupleId) {
            return res.json({ count: 0 });
        }

        const [results] = await promisePool.query(
            'SELECT COUNT(*) AS count FROM activities WHERE couple_id = ?',
            [coupleId]
        );
        res.json(results[0]);

    } catch (error) {
        console.error('Erreur lors du comptage des activités:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Ajouter une activité
router.post('/', async (req, res) => {
    try {
        const { activite, ressenti, date, heure, lieu } = req.body;
        const userId = req.user.id;
        const coupleId = req.user.coupleId;

        if (!coupleId) {
            return res.status(400).json({ error: 'Vous devez être lié à un couple pour ajouter une activité.' });
        }

        const query = 'INSERT INTO activities (activite, ressenti, date, heure, lieu, user_id, couple_id) VALUES (?, ?, ?, ?, ?, ?, ?)';
        const [result] = await promisePool.query(query, [activite, ressenti, date, heure, lieu, userId, coupleId]);

        res.status(201).json({
            id: result.insertId,
            activite,
            ressenti,
            date,
            heure,
            lieu,
            user_id: userId,
            couple_id: coupleId
        });

    } catch (error) {
        console.error('Erreur lors de l\'ajout de l\'activité:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Modifier une activité
router.put('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const { activite, ressenti, date, heure, lieu } = req.body;
        const coupleId = req.user.coupleId;

        if (!coupleId) {
            return res.status(403).json({ error: 'Non autorisé.' });
        }

        // Vérifier que l'activité appartient au couple
        const [activities] = await promisePool.query(
            'SELECT couple_id FROM activities WHERE id = ?',
            [id]
        );

        if (activities.length === 0) {
            return res.status(404).json({ error: 'Activité non trouvée.' });
        }

        if (activities[0].couple_id !== coupleId) {
            return res.status(403).json({ error: 'Non autorisé à modifier cette activité.' });
        }

        const query = 'UPDATE activities SET activite = ?, ressenti = ?, date = ?, heure = ?, lieu = ? WHERE id = ?';
        await promisePool.query(query, [activite, ressenti, date, heure, lieu, id]);

        res.json({ id, activite, ressenti, date, heure, lieu });

    } catch (error) {
        console.error('Erreur lors de la modification de l\'activité:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Supprimer une activité
router.delete('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const coupleId = req.user.coupleId;

        if (!coupleId) {
            return res.status(403).json({ error: 'Non autorisé.' });
        }

        // Vérifier que l'activité appartient au couple
        const [activities] = await promisePool.query(
            'SELECT couple_id FROM activities WHERE id = ?',
            [id]
        );

        if (activities.length === 0) {
            return res.status(404).json({ error: 'Activité non trouvée.' });
        }

        if (activities[0].couple_id !== coupleId) {
            return res.status(403).json({ error: 'Non autorisé à supprimer cette activité.' });
        }

        await promisePool.query('DELETE FROM activities WHERE id = ?', [id]);
        res.status(204).send();

    } catch (error) {
        console.error('Erreur lors de la suppression de l\'activité:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;

