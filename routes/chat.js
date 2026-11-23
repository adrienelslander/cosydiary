const express = require('express');
const router = express.Router();
const { promisePool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const realtime = require('../lib/realtime');
const push = require('../lib/push');
const { rateLimit } = require('../lib/ratelimit');

const sendLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, message: 'Doucement : trop de messages d\'un coup.' });

router.use(authenticateToken);

const PAGE_SIZE = 50;

// Historique : les messages les plus RÉCENTS (auparavant on renvoyait les 100 plus anciens),
// pagination avec ?before=<id> pour remonter dans le temps.
router.get('/messages', async (req, res) => {
    try {
        const { id: userId, partnerId, coupleId } = req.user;
        if (!partnerId || !coupleId) {
            return res.json({ messages: [], hasPartner: false, hasMore: false });
        }

        const limit = Math.min(200, parseInt(req.query.limit, 10) || PAGE_SIZE);
        const before = parseInt(req.query.before, 10);
        const params = [coupleId];
        let where = 'm.couple_id = ?';
        if (before) {
            where += ' AND m.id < ?';
            params.push(before);
        }
        params.push(limit + 1);

        const [rows] = await promisePool.query(
            `SELECT m.id, m.sender_id, m.receiver_id, m.couple_id, m.content, m.is_read, m.created_at, m.hearts,
                    u.username AS sender_name
             FROM messages m
             JOIN users u ON m.sender_id = u.id
             WHERE ${where}
             ORDER BY m.id DESC
             LIMIT ?`,
            params
        );

        const hasMore = rows.length > limit;
        const messages = rows.slice(0, limit).reverse();

        if (!before) {
            await promisePool.query(
                'UPDATE messages SET is_read = TRUE WHERE receiver_id = ? AND couple_id = ? AND is_read = FALSE',
                [userId, coupleId]
            );
            req.app.get('io')?.to(`user:${partnerId}`).emit('messages-read', {});
        }

        res.json({ messages, hasPartner: true, hasMore });
    } catch (error) {
        console.error('Erreur lors de la récupération des messages:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Envoi (secours si le WebSocket n'est pas disponible)
router.post('/messages', sendLimiter, async (req, res) => {
    try {
        const { id: userId, partnerId, coupleId, username } = req.user;
        const content = String(req.body.content || '').trim().substring(0, 5000);

        if (!partnerId || !coupleId) {
            return res.status(400).json({ error: 'Vous devez être lié à un partenaire pour envoyer des messages.' });
        }
        if (!content) {
            return res.status(400).json({ error: 'Le message ne peut pas être vide.' });
        }

        const [result] = await promisePool.query(
            'INSERT INTO messages (sender_id, receiver_id, content, couple_id) VALUES (?, ?, ?, ?)',
            [userId, partnerId, content, coupleId]
        );

        const message = {
            id: result.insertId,
            sender_id: userId,
            receiver_id: partnerId,
            couple_id: coupleId,
            content,
            is_read: false,
            created_at: new Date(),
            sender_name: username
        };

        const io = req.app.get('io');
        io?.to(`user:${partnerId}`).emit('new-message', message);
        io?.to(`user:${userId}`).emit('message-sent', message);
        notifyMessage(message);

        res.status(201).json(message);
    } catch (error) {
        console.error('Erreur lors de l\'envoi du message:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Supprimer un de ses propres messages
// Combo de cœurs : appuis répétés sur le bouton cœur → le dernier cœur envoyé
// voit son compteur augmenter (au lieu d'empiler des dizaines de messages)
const HEART_CONTENTS = ['\u2665', '\u2665\ufe0f', '\u2764\ufe0f', '\u2764', '\ud83d\udc9b'];
const MAX_HEARTS = 9999;
const heartLimiter = rateLimit({ windowMs: 60 * 1000, max: 240, message: 'Doucement avec les cœurs !' });
router.post('/messages/:id/hearts', heartLimiter, async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        const add = Math.max(1, Math.min(50, parseInt(req.body.add, 10) || 1));
        const [rows] = await promisePool.query('SELECT id, sender_id, couple_id, content FROM messages WHERE id = ?', [id]);
        const m = rows[0];
        if (!m || m.couple_id !== req.user.coupleId) return res.status(404).json({ error: 'Message introuvable.' });
        if (m.sender_id !== req.user.id || !HEART_CONTENTS.includes(String(m.content).trim())) {
            return res.status(400).json({ error: 'Seul votre dernier cœur peut être enchaîné.' });
        }
        const [[last]] = await promisePool.query('SELECT MAX(id) AS id FROM messages WHERE couple_id = ?', [m.couple_id]);
        if (Number(last.id) !== id) return res.status(409).json({ error: 'Le combo est terminé.' });

        await promisePool.query('UPDATE messages SET hearts = LEAST(hearts + ?, ?) WHERE id = ?', [add, MAX_HEARTS, id]);
        const [[row]] = await promisePool.query('SELECT hearts FROM messages WHERE id = ?', [id]);
        const data = { id, hearts: Number(row.hearts), add };
        realtime.emitTo(req.user.partnerId, 'message-hearts', data);
        const io = req.app.get('io');
        const socketId = req.get('X-Socket-Id');
        if (io) (socketId ? io.to(realtime.room(req.user.id)).except(socketId) : io.to(realtime.room(req.user.id))).emit('message-hearts', data);
        res.json(data);
    } catch (error) {
        console.error('Erreur combo de cœurs:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.delete('/messages/:id', async (req, res) => {
    try {
        const [rows] = await promisePool.query('SELECT sender_id, couple_id FROM messages WHERE id = ?', [req.params.id]);
        if (!rows.length) return res.status(404).json({ error: 'Message introuvable.' });
        if (rows[0].sender_id !== req.user.id) return res.status(403).json({ error: 'Vous ne pouvez supprimer que vos messages.' });
        await promisePool.query('DELETE FROM messages WHERE id = ?', [req.params.id]);
        const data = { id: Number(req.params.id) };
        realtime.emitTo(req.user.id, 'message-deleted', data);
        realtime.emitTo(req.user.partnerId, 'message-deleted', data);
        res.status(204).send();
    } catch (error) {
        console.error('Erreur suppression message:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.get('/unread', async (req, res) => {
    try {
        const [results] = await promisePool.query(
            'SELECT COUNT(*) AS count FROM messages WHERE receiver_id = ? AND is_read = FALSE',
            [req.user.id]
        );
        res.json({ unreadCount: Number(results[0].count) });
    } catch (error) {
        console.error('Erreur lors du comptage des messages non lus:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.post('/mark-read', async (req, res) => {
    try {
        const { id: userId, coupleId, partnerId } = req.user;
        if (coupleId) {
            await promisePool.query(
                'UPDATE messages SET is_read = TRUE WHERE receiver_id = ? AND couple_id = ? AND is_read = FALSE',
                [userId, coupleId]
            );
            if (partnerId) req.app.get('io')?.to(`user:${partnerId}`).emit('messages-read', {});
        }
        res.json({ success: true });
    } catch (error) {
        console.error('Erreur lors du marquage des messages:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

/** Notification push du destinataire s'il n'a pas l'application sous les yeux */
async function notifyMessage(message) {
    if (realtime.isActive(message.receiver_id)) return;
    const body = message.content.length > 140 ? `${message.content.slice(0, 140)}…` : message.content;
    // Nombre de messages non lus : affiché en pastille sur l'icône de l'application
    let badge;
    try {
        const [[row]] = await promisePool.query('SELECT COUNT(*) AS n FROM messages WHERE receiver_id = ? AND is_read = FALSE', [message.receiver_id]);
        badge = Number(row.n);
    } catch (e) { /* pastille sans nombre */ }
    push.notifyUser(message.receiver_id, {
        title: message.sender_name,
        body: message.content.trim() === '\u2665' ? 'vous envoie un cœur' : body,
        url: '/app#chat',
        tag: 'chat',
        badge
    }).catch(() => {});
}

module.exports = router;
module.exports.notifyMessage = notifyMessage;
