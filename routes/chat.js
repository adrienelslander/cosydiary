const express = require('express');
const router = express.Router();
const { promisePool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const realtime = require('../lib/realtime');
const push = require('../lib/push');
const { rateLimit } = require('../lib/ratelimit');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { UPLOAD_DIR } = require('../lib/images');
const { attachReactions, removeFor } = require('../lib/reactions');
const { MOODS } = require('../lib/moods');
const { cleanShape } = require('../lib/arrows');
const quota = require('../lib/quota');

/** Message auquel on répond : vérifié (même couple) et résumé pour l'affichage */
async function replyInfo(replyTo, coupleId) {
    const id = parseInt(replyTo, 10);
    if (!id) return { reply_to: null };
    const [[r]] = await promisePool.query('SELECT id, sender_id, content, kind FROM messages WHERE id = ? AND couple_id = ?', [id, coupleId]);
    if (!r) return { reply_to: null };
    return { reply_to: r.id, reply_sender_id: r.sender_id, reply_kind: r.kind, reply_content: String(r.content).slice(0, 140) };
}

// ---------- Messages vocaux ----------
const VOICE_DIR = path.join(UPLOAD_DIR, 'voice');
const AUDIO_EXT = { 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a', 'audio/aac': '.aac', 'audio/webm': '.webm', 'audio/ogg': '.ogg', 'audio/mpeg': '.mp3' };
const audioType = (mime) => String(mime || '').split(';')[0].trim().toLowerCase();
const voiceUpload = multer({
    storage: multer.diskStorage({
        destination: (req, file, cb) => { fs.mkdirSync(VOICE_DIR, { recursive: true }); cb(null, VOICE_DIR); },
        filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(16).toString('hex')}${AUDIO_EXT[audioType(file.mimetype)]}`)
    }),
    fileFilter: (req, file, cb) => (AUDIO_EXT[audioType(file.mimetype)] ? cb(null, true) : cb(Object.assign(new Error('Format audio non pris en charge.'), { status: 400 }))),
    limits: { fileSize: 12 * 1024 * 1024, files: 1 }
});
const voiceLimiter = rateLimit({ windowMs: 60 * 1000, max: 20, message: 'Doucement : trop de messages vocaux d\'un coup.' });

/** Signature d'un fichier audio (MP4/M4A, WebM, Ogg, MP3, AAC) */
function hasAudioSignature(file) {
    try {
        const fd = fs.openSync(file, 'r');
        const b = Buffer.alloc(12);
        fs.readSync(fd, b, 0, 12, 0);
        fs.closeSync(fd);
        return b.slice(4, 8).toString('latin1') === 'ftyp' || b.readUInt32BE(0) === 0x1A45DFA3 ||
            b.slice(0, 4).toString('latin1') === 'OggS' || b.slice(0, 3).toString('latin1') === 'ID3' ||
            (b[0] === 0xFF && (b[1] & 0xF0) === 0xF0) || (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0);
    } catch (e) { return false; }
}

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
            `SELECT m.id, m.sender_id, m.receiver_id, m.couple_id, m.content, m.is_read, m.created_at, m.hearts, m.kind, m.attachment, m.duration,
                    m.reply_to, r.sender_id AS reply_sender_id, r.kind AS reply_kind, LEFT(r.content, 140) AS reply_content,
                    u.username AS sender_name
             FROM messages m
             JOIN users u ON m.sender_id = u.id
             LEFT JOIN messages r ON r.id = m.reply_to AND r.couple_id = m.couple_id
             WHERE ${where}
             ORDER BY m.id DESC
             LIMIT ?`,
            params
        );

        const hasMore = rows.length > limit;
        const messages = await attachReactions('message', rows.slice(0, limit).reverse());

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

        const reply = await replyInfo(req.body.replyTo, coupleId);
        const [result] = await promisePool.query(
            'INSERT INTO messages (sender_id, receiver_id, content, couple_id, reply_to) VALUES (?, ?, ?, ?, ?)',
            [userId, partnerId, content, coupleId, reply.reply_to]
        );

        const message = {
            id: result.insertId,
            sender_id: userId,
            receiver_id: partnerId,
            couple_id: coupleId,
            content,
            is_read: false,
            created_at: new Date(),
            sender_name: username,
            reactions: [],
            ...reply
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

// Envoi d'un message vocal (champ « audio », durée en secondes dans « duration »)
router.post('/voice', voiceLimiter, (req, res, next) => {
    voiceUpload.single('audio')(req, res, (err) => {
        if (!err) return next();
        if (req.file) fs.unlink(req.file.path, () => {});
        const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Message vocal trop long.' : (err.message || 'Envoi impossible.');
        res.status(err.status || 400).json({ error: msg });
    });
}, async (req, res) => {
    const file = req.file;
    try {
        const { id: userId, partnerId, coupleId, username } = req.user;
        if (!file) return res.status(400).json({ error: 'Aucun enregistrement reçu.' });
        if (!partnerId || !coupleId) { fs.unlink(file.path, () => {}); return res.status(400).json({ error: 'Liez d\'abord vos comptes.' }); }
        if (!hasAudioSignature(file.path)) { fs.unlink(file.path, () => {}); return res.status(400).json({ error: 'Enregistrement illisible.' }); }
        const room = await quota.check(coupleId, file.size);
        if (!room.ok) { fs.unlink(file.path, () => {}); return res.status(413).json({ error: quota.fullMessage(room), quota: true }); }
        const duration = Math.max(1, Math.min(600, Math.round(Number(req.body.duration) || 1)));
        const attachment = `voice/${file.filename}`;
        const content = 'Message vocal';
        const reply = await replyInfo(req.body.replyTo, coupleId);
        const [r] = await promisePool.query(
            'INSERT INTO messages (sender_id, receiver_id, content, couple_id, kind, attachment, attachment_size, duration, reply_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [userId, partnerId, content, coupleId, 'voice', attachment, file.size, duration, reply.reply_to]
        );
        const message = {
            id: r.insertId, sender_id: userId, receiver_id: partnerId, couple_id: coupleId, content, is_read: false,
            created_at: new Date(), sender_name: username, kind: 'voice', attachment, duration, hearts: 1, reactions: [], ...reply,
            client_id: req.body.clientId ? String(req.body.clientId).slice(0, 40) : null
        };
        const io = req.app.get('io');
        io?.to(`user:${partnerId}`).emit('new-message', message);
        io?.to(`user:${userId}`).emit('message-sent', message);
        notifyMessage(message);
        res.status(201).json(message);
    } catch (error) {
        console.error('Message vocal :', error);
        if (file) fs.unlink(file.path, () => {});
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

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

// Supprimer un de ses propres messages
router.delete('/messages/:id', async (req, res) => {
    try {
        const [rows] = await promisePool.query('SELECT sender_id, couple_id, attachment FROM messages WHERE id = ?', [req.params.id]);
        if (!rows.length) return res.status(404).json({ error: 'Message introuvable.' });
        if (rows[0].sender_id !== req.user.id) return res.status(403).json({ error: 'Vous ne pouvez supprimer que vos messages.' });
        await promisePool.query('DELETE FROM messages WHERE id = ?', [req.params.id]);
        await removeFor('message', [Number(req.params.id)]);
        // Fichier audio : supprimé s'il n'est plus utilisé (une copie de couple peut le partager)
        if (rows[0].attachment) {
            const [[used]] = await promisePool.query('SELECT COUNT(*) AS n FROM messages WHERE attachment = ?', [rows[0].attachment]);
            if (!Number(used.n)) fs.unlink(path.join(UPLOAD_DIR, rows[0].attachment), () => {});
        }
        const data = { id: Number(req.params.id) };
        realtime.emitTo(req.user.id, 'message-deleted', data);
        realtime.emitTo(req.user.partnerId, 'message-deleted', data);
        res.status(204).send();
    } catch (error) {
        console.error('Erreur suppression message:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// ---------- Flèches dessinées ----------
// Chacun peut relier deux messages par une flèche tracée au doigt ; seul son auteur peut l'effacer.
// Aucune notification : l'autre la découvre en ouvrant la conversation (ou en direct s'il y est).
const arrowLimiter = rateLimit({ windowMs: 60 * 1000, max: 60, message: 'Doucement avec les flèches !' });
const arrowJson = (r) => ({ id: r.id, user_id: r.user_id, from_id: r.from_id, to_id: r.to_id, shape: typeof r.shape === 'string' ? JSON.parse(r.shape) : r.shape });

router.get('/arrows', async (req, res) => {
    try {
        if (!req.user.coupleId) return res.json({ arrows: [] });
        const [rows] = await promisePool.query(
            'SELECT id, user_id, from_id, to_id, shape FROM chat_arrows WHERE couple_id = ? ORDER BY id DESC LIMIT 2000',
            [req.user.coupleId]
        );
        res.json({ arrows: rows.reverse().map(arrowJson) });
    } catch (error) {
        console.error('Erreur flèches:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.post('/arrows', arrowLimiter, async (req, res) => {
    try {
        const { id: userId, partnerId, coupleId } = req.user;
        if (!coupleId) return res.status(400).json({ error: 'Vous devez être lié à votre moitié.' });
        const from = parseInt(req.body.from, 10);
        const to = parseInt(req.body.to, 10);
        const shape = cleanShape(req.body.shape);
        if (!from || !to || from === to || !shape) return res.status(400).json({ error: 'Flèche invalide.' });
        const [found] = await promisePool.query('SELECT id FROM messages WHERE id IN (?, ?) AND couple_id = ?', [from, to, coupleId]);
        if (found.length !== 2) return res.status(404).json({ error: 'Message introuvable.' });
        const [r] = await promisePool.query(
            'INSERT INTO chat_arrows (couple_id, user_id, from_id, to_id, shape) VALUES (?, ?, ?, ?, ?)',
            [coupleId, userId, from, to, JSON.stringify(shape)]
        );
        const arrow = { id: r.insertId, user_id: userId, from_id: from, to_id: to, shape };
        realtime.emitTo(userId, 'arrow-added', arrow);
        realtime.emitTo(partnerId, 'arrow-added', arrow);
        res.status(201).json(arrow);
    } catch (error) {
        console.error('Erreur flèche:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.delete('/arrows/:id', async (req, res) => {
    try {
        const [[row]] = await promisePool.query('SELECT user_id, couple_id FROM chat_arrows WHERE id = ?', [req.params.id]);
        if (!row || row.couple_id !== req.user.coupleId) return res.status(404).json({ error: 'Flèche introuvable.' });
        if (row.user_id !== req.user.id) return res.status(403).json({ error: 'Seul son auteur peut effacer cette flèche.' });
        await promisePool.query('DELETE FROM chat_arrows WHERE id = ?', [req.params.id]);
        const data = { id: Number(req.params.id) };
        realtime.emitTo(req.user.id, 'arrow-removed', data);
        realtime.emitTo(req.user.partnerId, 'arrow-removed', data);
        res.status(204).send();
    } catch (error) {
        console.error('Erreur suppression flèche:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// ---------- Humeur du moment ----------
// Chaque changement est signalé dans la conversation par un message « système ».
// Plusieurs changements rapprochés (moins de 10 min, rien d'autre écrit entre-temps)
// modifient ce même message au lieu d'en empiler plusieurs.
const MOOD_MERGE_MS = 10 * 60 * 1000;
const moodLimiter = rateLimit({ windowMs: 60 * 1000, max: 30, message: 'Doucement : votre humeur change bien vite !' });

async function currentMoods(coupleId) {
    const [rows] = await promisePool.query(
        `SELECT m.user_id, m.mood, m.created_at FROM moods m
         JOIN (SELECT user_id, MAX(id) AS id FROM moods WHERE couple_id = ? GROUP BY user_id) last ON last.id = m.id`,
        [coupleId]
    );
    return rows.map(r => ({ userId: r.user_id, mood: r.mood, at: r.created_at }));
}

router.get('/moods', async (req, res) => {
    try {
        res.json({ moods: req.user.coupleId ? await currentMoods(req.user.coupleId) : [] });
    } catch (error) {
        console.error('Humeurs :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.post('/mood', moodLimiter, async (req, res) => {
    try {
        const { id: userId, partnerId, coupleId, username } = req.user;
        const mood = String(req.body.mood || '');
        if (!MOODS[mood]) return res.status(400).json({ error: 'Humeur inconnue.' });
        if (!partnerId || !coupleId) return res.status(400).json({ error: 'Liez d\'abord vos comptes.' });

        const [[last]] = await promisePool.query(
            'SELECT id, sender_id, kind, created_at FROM messages WHERE couple_id = ? ORDER BY id DESC LIMIT 1',
            [coupleId]
        );
        const io = req.app.get('io');
        if (last && last.kind === 'mood' && last.sender_id === userId && Date.now() - new Date(last.created_at).getTime() < MOOD_MERGE_MS) {
            await promisePool.query('UPDATE messages SET content = ?, is_read = FALSE WHERE id = ?', [mood, last.id]);
            const [[lm]] = await promisePool.query('SELECT MAX(id) AS id FROM moods WHERE user_id = ? AND couple_id = ?', [userId, coupleId]);
            if (lm?.id) await promisePool.query('UPDATE moods SET mood = ? WHERE id = ?', [mood, lm.id]);
            else await promisePool.query('INSERT INTO moods (couple_id, user_id, mood) VALUES (?, ?, ?)', [coupleId, userId, mood]);
            const data = { id: last.id, content: mood };
            io?.to(`user:${partnerId}`).emit('message-updated', data);
            io?.to(`user:${userId}`).emit('message-updated', data);
            return res.json({ id: last.id, mood, merged: true, moods: await currentMoods(coupleId) });
        }

        await promisePool.query('INSERT INTO moods (couple_id, user_id, mood) VALUES (?, ?, ?)', [coupleId, userId, mood]);
        const [r] = await promisePool.query(
            'INSERT INTO messages (sender_id, receiver_id, content, couple_id, kind) VALUES (?, ?, ?, ?, ?)',
            [userId, partnerId, mood, coupleId, 'mood']
        );
        const message = {
            id: r.insertId, sender_id: userId, receiver_id: partnerId, couple_id: coupleId, content: mood, kind: 'mood',
            is_read: false, created_at: new Date(), sender_name: username, reactions: []
        };
        io?.to(`user:${partnerId}`).emit('new-message', message);
        io?.to(`user:${userId}`).emit('message-sent', message);
        notifyMessage(message);
        res.status(201).json({ ...message, moods: await currentMoods(coupleId) });
    } catch (error) {
        console.error('Humeur :', error);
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
        body: message.kind === 'mood' ? `Humeur du moment : ${MOODS[message.content]?.label || message.content}` : message.kind === 'voice' ? `Message vocal (${Math.floor(message.duration / 60)}:${String(message.duration % 60).padStart(2, '0')})` : message.content.trim() === '\u2665' ? 'vous envoie un cœur' : body,
        url: '/app#chat',
        tag: 'chat',
        badge
    }).catch(() => {});
}

module.exports = router;
module.exports.notifyMessage = notifyMessage;
module.exports.replyInfo = replyInfo;
