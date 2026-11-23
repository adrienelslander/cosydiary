const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const push = require('../lib/push');
const { promisePool } = require('../config/db');

router.use(authenticateToken);

router.get('/key', async (req, res) => {
    res.json({
        enabled: push.isReady(),
        publicKey: push.getPublicKey(),
        devices: await push.countFor(req.user.id).catch(() => 0)
    });
});

router.post('/subscribe', async (req, res) => {
    try {
        await push.subscribe(req.user.id, req.body.subscription, req.headers['user-agent']);
        res.json({ success: true });
    } catch (e) {
        res.status(400).json({ error: e.message || 'Abonnement impossible.' });
    }
});

router.post('/unsubscribe', async (req, res) => {
    try {
        await push.unsubscribe(req.user.id, req.body.endpoint);
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Préférences : souvenirs du jour (« il y a un an… »), rappel de la question du jour
router.get('/prefs', async (req, res) => {
    const [[u]] = await promisePool.query('SELECT notify_memories, notify_question FROM users WHERE id = ?', [req.user.id]);
    res.json({ memories: !!u?.notify_memories, question: !!u?.notify_question });
});

router.put('/prefs', async (req, res) => {
    const fields = [];
    const values = [];
    if (typeof req.body.memories === 'boolean') { fields.push('notify_memories = ?'); values.push(req.body.memories ? 1 : 0); }
    if (typeof req.body.question === 'boolean') { fields.push('notify_question = ?'); values.push(req.body.question ? 1 : 0); }
    if (!fields.length) return res.status(400).json({ error: 'Rien à modifier.' });
    await promisePool.query(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`, [...values, req.user.id]);
    res.json({ success: true });
});

router.post('/test', async (req, res) => {
    const sent = await push.notifyUser(req.user.id, {
        title: 'Cosy Diary',
        body: 'Les notifications fonctionnent sur cet appareil !',
        url: '/app#profile',
        tag: 'test'
    }).catch(() => 0);
    if (!sent) return res.status(400).json({ error: 'Aucun appareil abonné aux notifications.' });
    res.json({ sent });
});

module.exports = router;
