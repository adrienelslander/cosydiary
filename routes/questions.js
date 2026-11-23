/**
 * Question du jour : chacun répond de son côté ; la réponse de l'autre ne se
 * dévoile qu'une fois qu'on a soi-même répondu (ou le lendemain).
 */
const express = require('express');
const router = express.Router();
const { promisePool, localDate } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const { questionFor } = require('../lib/questions');
const realtime = require('../lib/realtime');
const push = require('../lib/push');

router.use(authenticateToken);

const today = () => localDate(new Date());
const dayStr = (d) => (d instanceof Date ? localDate(d) : String(d).slice(0, 10));

/** Mise en forme d'une journée : la réponse de l'autre reste cachée tant qu'on n'a pas répondu (le jour même) */
function shape(day, question, rows, userId) {
    const mine = rows.find(r => r.user_id === userId) || null;
    const theirs = rows.find(r => r.user_id !== userId) || null;
    const isToday = day === today();
    const reveal = !!mine || !isToday;
    return {
        day,
        question,
        isToday,
        mine: mine ? { answer: mine.answer, at: mine.updated_at || mine.created_at } : null,
        partnerAnswered: !!theirs,
        theirs: theirs && reveal ? { answer: theirs.answer, at: theirs.updated_at || theirs.created_at, name: theirs.username } : null
    };
}

router.get('/today', async (req, res) => {
    try {
        const { id: userId, coupleId } = req.user;
        if (!coupleId) return res.json(null);
        const day = today();
        const [rows] = await promisePool.query(
            `SELECT q.user_id, q.answer, q.question, q.created_at, q.updated_at, u.username
             FROM question_answers q JOIN users u ON u.id = q.user_id
             WHERE q.couple_id = ? AND q.day = ?`,
            [coupleId, day]
        );
        // La question enregistrée fait foi (si la liste change, on garde celle du jour)
        const question = rows[0]?.question || questionFor(coupleId, day).text;
        res.json(shape(day, question, rows, userId));
    } catch (error) {
        console.error('Question du jour :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.post('/today', async (req, res) => {
    try {
        const { id: userId, coupleId, partnerId, username } = req.user;
        if (!coupleId) return res.status(400).json({ error: 'Liez d\'abord vos comptes.' });
        const answer = String(req.body.answer || '').trim().slice(0, 2000);
        if (!answer) return res.status(400).json({ error: 'Écrivez votre réponse.' });
        const day = today();
        const [existing] = await promisePool.query('SELECT question FROM question_answers WHERE couple_id = ? AND day = ? LIMIT 1', [coupleId, day]);
        const question = existing[0]?.question || questionFor(coupleId, day).text;
        const [[prev]] = await promisePool.query('SELECT COUNT(*) AS n FROM question_answers WHERE couple_id = ? AND day = ? AND user_id = ?', [coupleId, day, userId]);
        await promisePool.query(
            `INSERT INTO question_answers (couple_id, day, user_id, question, answer) VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE answer = VALUES(answer)`,
            [coupleId, day, userId, question, answer]
        );
        const [rows] = await promisePool.query(
            `SELECT q.user_id, q.answer, q.created_at, q.updated_at, u.username
             FROM question_answers q JOIN users u ON u.id = q.user_id WHERE q.couple_id = ? AND q.day = ?`,
            [coupleId, day]
        );
        const data = shape(day, question, rows, userId);
        realtime.changed({ ...req.user, socketId: req.get('X-Socket-Id') }, 'question');
        // Première réponse du jour : prévenir l'autre (sans dévoiler la réponse)
        if (!Number(prev.n) && partnerId) {
            const partnerAnswered = rows.some(r => r.user_id === partnerId);
            push.notifyUser(partnerId, {
                title: `${username} a répondu à la question du jour`,
                body: partnerAnswered ? 'Découvrez sa réponse !' : 'Répondez à votre tour pour découvrir sa réponse.',
                url: '/app#home',
                tag: 'question'
            }).catch(() => {});
        }
        res.json(data);
    } catch (error) {
        console.error('Réponse à la question du jour :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

/** Historique : les jours où au moins l'un de vous a répondu (du plus récent au plus ancien) */
router.get('/history', async (req, res) => {
    try {
        const { id: userId, coupleId } = req.user;
        if (!coupleId) return res.json({ items: [], hasMore: false });
        // Jours passés seulement : celui d'aujourd'hui est servi par /today
        const before = /^\d{4}-\d{2}-\d{2}$/.test(req.query.before || '') ? req.query.before : today();
        const [days] = await promisePool.query(
            'SELECT DISTINCT day FROM question_answers WHERE couple_id = ? AND day < ? ORDER BY day DESC LIMIT 31',
            [coupleId, before]
        );
        const list = days.slice(0, 30).map(d => dayStr(d.day));
        if (!list.length) return res.json({ items: [], hasMore: false });
        const [rows] = await promisePool.query(
            `SELECT q.day, q.user_id, q.question, q.answer, q.created_at, q.updated_at, u.username
             FROM question_answers q JOIN users u ON u.id = q.user_id
             WHERE q.couple_id = ? AND q.day IN (?)`,
            [coupleId, list]
        );
        const items = list.map(day => {
            const r = rows.filter(x => dayStr(x.day) === day);
            return shape(day, r[0].question, r, userId);
        });
        res.json({ items, hasMore: days.length > 30 });
    } catch (error) {
        console.error('Historique des questions :', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;
