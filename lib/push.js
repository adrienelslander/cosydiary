/**
 * Notifications push (Web Push / VAPID).
 * Les clés VAPID sont créées automatiquement au premier démarrage et conservées en base
 * (table app_settings) : aucune configuration manuelle n'est nécessaire.
 */
const crypto = require('crypto');
const webpush = require('web-push');
const { promisePool } = require('../config/db');

let publicKey = null;
let ready = false;

async function getSetting(name) {
    const [rows] = await promisePool.query('SELECT value FROM app_settings WHERE name = ?', [name]);
    return rows[0]?.value || null;
}

async function setSetting(name, value) {
    await promisePool.query(
        'INSERT INTO app_settings (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)',
        [name, value]
    );
}

async function init() {
    try {
        let pub = process.env.VAPID_PUBLIC_KEY || await getSetting('vapid_public');
        let priv = process.env.VAPID_PRIVATE_KEY || await getSetting('vapid_private');
        if (!pub || !priv) {
            const keys = webpush.generateVAPIDKeys();
            pub = keys.publicKey;
            priv = keys.privateKey;
            await setSetting('vapid_public', pub);
            await setSetting('vapid_private', priv);
            console.log('🔑 Clés de notifications push générées');
        }
        const subject = process.env.VAPID_SUBJECT || process.env.PUBLIC_URL || 'https://cosydiary.space';
        webpush.setVapidDetails(subject, pub, priv);
        publicKey = pub;
        ready = true;
    } catch (e) {
        console.error('⚠️  Notifications push désactivées :', e.message);
    }
}

const hashEndpoint = (endpoint) => crypto.createHash('sha256').update(endpoint).digest('hex');

async function subscribe(userId, sub, userAgent) {
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) throw new Error('Abonnement invalide');
    await promisePool.query(
        `INSERT INTO push_subscriptions (user_id, endpoint_hash, endpoint, p256dh, auth, user_agent)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), p256dh = VALUES(p256dh), auth = VALUES(auth), user_agent = VALUES(user_agent)`,
        [userId, hashEndpoint(sub.endpoint), sub.endpoint, sub.keys.p256dh, sub.keys.auth, String(userAgent || '').substring(0, 255)]
    );
}

async function unsubscribe(userId, endpoint) {
    if (!endpoint) return;
    await promisePool.query('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint_hash = ?', [userId, hashEndpoint(endpoint)]);
}

async function countFor(userId) {
    const [[r]] = await promisePool.query('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', [userId]);
    return Number(r.n);
}

/**
 * Envoie une notification à tous les appareils d'un utilisateur.
 * payload : { title, body, url, tag }
 */
async function notifyUser(userId, payload) {
    if (!ready || !userId) return 0;
    const [subs] = await promisePool.query('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?', [userId]);
    let sent = 0;
    await Promise.all(subs.map(async (s) => {
        try {
            await webpush.sendNotification(
                { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
                JSON.stringify(payload),
                { TTL: 60 * 60 * 24, urgency: 'normal' }
            );
            sent++;
        } catch (err) {
            if (err.statusCode === 404 || err.statusCode === 410) {
                await promisePool.query('DELETE FROM push_subscriptions WHERE id = ?', [s.id]).catch(() => {});
            } else {
                console.warn('Push non envoyée :', err.statusCode || err.message);
            }
        }
    }));
    return sent;
}

module.exports = { init, subscribe, unsubscribe, notifyUser, countFor, getPublicKey: () => publicKey, isReady: () => ready };
