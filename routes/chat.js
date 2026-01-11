const express = require('express');
const router = express.Router();
const { promisePool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');

// Toutes les routes sont protégées
router.use(authenticateToken);

// Obtenir l'historique des messages avec le partenaire
router.get('/messages', async (req, res) => {
    try {
        const userId = req.user.id;
        const partnerId = req.user.partnerId;
        const coupleId = req.user.coupleId;

        if (!partnerId || !coupleId) {
            return res.json({ messages: [], hasPartner: false });
        }

        const query = `
            SELECT m.*, u.username as sender_name 
            FROM messages m 
            JOIN users u ON m.sender_id = u.id
            WHERE m.couple_id = ?
            ORDER BY m.created_at ASC
            LIMIT 100
        `;

        const [messages] = await promisePool.query(query, [coupleId]);

        // Marquer les messages reçus comme lus
        await promisePool.query(
            'UPDATE messages SET is_read = TRUE WHERE receiver_id = ? AND couple_id = ?',
            [userId, coupleId]
        );

        res.json({ messages, hasPartner: true });

    } catch (error) {
        console.error('Erreur lors de la récupération des messages:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Envoyer un message
router.post('/messages', async (req, res) => {
    try {
        const { content } = req.body;
        const userId = req.user.id;
        const partnerId = req.user.partnerId;
        const coupleId = req.user.coupleId;

        if (!partnerId || !coupleId) {
            return res.status(400).json({ error: 'Vous devez être lié à un partenaire pour envoyer des messages.' });
        }

        if (!content || content.trim() === '') {
            return res.status(400).json({ error: 'Le message ne peut pas être vide.' });
        }

        const query = 'INSERT INTO messages (sender_id, receiver_id, content, couple_id) VALUES (?, ?, ?, ?)';
        const [result] = await promisePool.query(query, [userId, partnerId, content.trim(), coupleId]);

        const message = {
            id: result.insertId,
            sender_id: userId,
            receiver_id: partnerId,
            couple_id: coupleId,
            content: content.trim(),
            is_read: false,
            created_at: new Date(),
            sender_name: req.user.username
        };

        res.status(201).json(message);

    } catch (error) {
        console.error('Erreur lors de l\'envoi du message:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Obtenir le nombre de messages non lus
router.get('/unread', async (req, res) => {
    try {
        const userId = req.user.id;

        const [results] = await promisePool.query(
            'SELECT COUNT(*) as count FROM messages WHERE receiver_id = ? AND is_read = FALSE',
            [userId]
        );

        res.json({ unreadCount: results[0].count });

    } catch (error) {
        console.error('Erreur lors du comptage des messages non lus:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Marquer tous les messages comme lus
router.post('/mark-read', async (req, res) => {
    try {
        const userId = req.user.id;
        const coupleId = req.user.coupleId;

        if (!coupleId) {
            return res.json({ success: true });
        }

        await promisePool.query(
            'UPDATE messages SET is_read = TRUE WHERE receiver_id = ? AND couple_id = ?',
            [userId, coupleId]
        );

        res.json({ success: true });

    } catch (error) {
        console.error('Erreur lors du marquage des messages:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;

