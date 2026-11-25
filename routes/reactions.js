/**
 * Réagir à un message, un souvenir ou une photo (une réaction par personne).
 *   PUT  /api/reactions/:type/:id          { reaction }  → choisir (ou retirer avec null)
 *   POST /api/reactions/:type/:id/hearts   { add }       → enchaîner des cœurs (combo)
 */
const express = require('express');
const router = express.Router();
const { promisePool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const realtime = require('../lib/realtime');
const push = require('../lib/push');
const { rateLimit } = require('../lib/ratelimit');
const { REACTIONS, TYPES, MAX_COUNT, reactionsFor, targetExists } = require('../lib/reactions');

router.use(authenticateToken);

const limiter = rateLimit({ windowMs: 60 * 1000, max: 300, message: 'Doucement avec les réactions !' });
const LABELS = { heart: 'un cœur', haha: 'un fou rire', wow: 'un « waouh »', sad: 'une larme', thumb: 'un pouce levé', fire: 'une flamme' };
const WHAT = { message: 'votre message', activity: 'votre souvenir', photo: 'votre photo' };
const URL = { message: '/app#chat', activity: '/app#journal', photo: '/app#album' };

async function check(req, res) {
    const { type } = req.params;
    const id = parseInt(req.params.id, 10);
    if (!Object.hasOwn(TYPES, type) || !id) { res.status(400).json({ error: 'Élément inconnu.' }); return null; }
    if (!req.user.coupleId || !(await targetExists(type, id, req.user.coupleId))) {
        res.status(404).json({ error: 'Élément introuvable.' });
        return null;
    }
    return { type, id };
}

async function share(req, type, id, extra = {}) {
    const reactions = (await reactionsFor(type, [id])).get(id) || [];
    const data = { type, id, reactions, by: req.user.id, ...extra };
    realtime.broadcast({ ...req.user, socketId: req.get('X-Socket-Id') }, 'reaction', data);
    return data;
}

router.put('/:type/:id', limiter, async (req, res) => {
    try {
        const t = await check(req, res);
        if (!t) return;
        const reaction = req.body.reaction ? String(req.body.reaction) : null;
        if (reaction && !REACTIONS.includes(reaction)) return res.status(400).json({ error: 'Réaction inconnue.' });
        const { id: userId, coupleId, partnerId, username } = req.user;
        if (reaction) {
            await promisePool.query(
                `INSERT INTO reactions (couple_id, target_type, target_id, user_id, reaction, count) VALUES (?, ?, ?, ?, ?, 1)
                 ON DUPLICATE KEY UPDATE reaction = VALUES(reaction), count = 1`,
                [coupleId, t.type, t.id, userId, reaction]
            );
        } else {
            await promisePool.query('DELETE FROM reactions WHERE target_type = ? AND target_id = ? AND user_id = ?', [t.type, t.id, userId]);
        }
        const data = await share(req, t.type, t.id);
        // Petite notification si votre moitié n'a pas l'application sous les yeux
        if (reaction && partnerId && !realtime.isActive(partnerId)) {
            push.notifyUser(partnerId, {
                title: username,
                body: `a réagi à ${WHAT[t.type]} : ${LABELS[reaction]}`,
                url: URL[t.type],
                tag: 'reaction'
            }).catch(() => {});
        }
        res.json(data);
    } catch (error) {
        console.error('Réaction :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.post('/:type/:id/hearts', limiter, async (req, res) => {
    try {
        const t = await check(req, res);
        if (!t) return;
        const add = Math.max(1, Math.min(50, parseInt(req.body.add, 10) || 1));
        await promisePool.query(
            `INSERT INTO reactions (couple_id, target_type, target_id, user_id, reaction, count) VALUES (?, ?, ?, ?, 'heart', ?)
             ON DUPLICATE KEY UPDATE count = IF(reaction = 'heart', LEAST(count + VALUES(count), ?), VALUES(count)), reaction = 'heart'`,
            [req.user.coupleId, t.type, t.id, req.user.id, add, MAX_COUNT]
        );
        res.json(await share(req, t.type, t.id, { add }));
    } catch (error) {
        console.error('Combo de cœurs :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;
