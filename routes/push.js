const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');
const push = require('../lib/push');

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

router.post('/test', async (req, res) => {
    const sent = await push.notifyUser(req.user.id, {
        title: 'Cosy Diary 💛',
        body: 'Les notifications fonctionnent sur cet appareil !',
        url: '/app#profile',
        tag: 'test'
    }).catch(() => 0);
    if (!sent) return res.status(400).json({ error: 'Aucun appareil abonné aux notifications.' });
    res.json({ sent });
});

module.exports = router;
