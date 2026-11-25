const express = require('express');
const router = express.Router();
const { promisePool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const backup = require('../lib/backup');
const { rateLimit } = require('../lib/ratelimit');
const quota = require('../lib/quota');

router.use(authenticateToken);

/** Administrateur : comptes listés dans ADMIN_EMAILS, sinon le tout premier compte créé */
async function isAdmin(user) {
    const list = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    if (list.length) return list.includes(user.email.toLowerCase());
    const [[first]] = await promisePool.query('SELECT MIN(id) AS id FROM users');
    return first?.id === user.id;
}

router.get('/status', async (req, res) => {
    const last = await backup.getStatus().catch(() => null);
    const admin = await isAdmin(req.user);
    const used = await quota.usage(req.user.coupleId).catch(() => 0);
    res.json({
        admin,
        storage: { used, limit: quota.limitBytes() },
        backup: last ? {
            ok: last.ok, at: last.at, method: last.method, photos: last.photos,
            error: admin ? last.error : undefined, dir: admin ? last.dir : undefined,
            mirror: last.mirror ? { configured: last.mirror.configured, ok: last.mirror.ok, at: last.mirror.at, target: admin ? last.mirror.target : undefined, error: admin ? last.mirror.error : undefined } : null
        } : null
    });
});

const backupLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 1, message: 'Une sauvegarde vient d\'être lancée, patientez quelques minutes.' });

router.post('/backup', backupLimiter, async (req, res) => {
    if (!(await isAdmin(req.user))) return res.status(403).json({ error: 'Réservé à l\'administrateur.' });
    const status = await backup.runBackup({ force: true });
    if (!status?.ok) return res.status(500).json({ error: status?.error || 'Sauvegarde déjà en cours.' });
    res.json(status);
});

module.exports = router;
