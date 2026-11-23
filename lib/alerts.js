/**
 * Alertes pour l'administrateur (sauvegarde ratée, site arrêté…).
 *  - E-mail : ALERT_EMAIL, sinon ADMIN_EMAILS, sinon l'e-mail du premier compte
 *    (seulement si l'envoi d'e-mails est configuré : SMTP_HOST…).
 *  - Notification sur les appareils de l'administrateur (si la base répond).
 * Une même alerte n'est envoyée qu'une fois toutes les 6 heures.
 */
const { promisePool } = require('../config/db');
const mailer = require('./mailer');

const sentAt = new Map();

async function adminUsers() {
    const emails = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    if (emails.length) {
        const [rows] = await promisePool.query('SELECT id, email FROM users WHERE LOWER(email) IN (?)', [emails]);
        return rows;
    }
    const [rows] = await promisePool.query('SELECT id, email FROM users ORDER BY id LIMIT 1');
    return rows;
}

async function alertAdmin(key, subject, text) {
    const last = sentAt.get(key) || 0;
    if (Date.now() - last < 6 * 3600 * 1000) return false;
    sentAt.set(key, Date.now());

    let admins = [];
    try { admins = await adminUsers(); } catch (e) { /* base injoignable : e-mail seulement */ }
    const to = process.env.ALERT_EMAIL || admins.map(a => a.email).filter(Boolean).join(',');
    if (to && mailer.enabled()) {
        await mailer.send({ to, subject: `Cosy Diary : ${subject}`, text, html: `<p>${text.replace(/[<>&]/g, '').replace(/\n/g, '<br>')}</p>` })
            .catch(e => console.warn('Alerte e-mail non envoyée :', e.message));
    }
    try {
        const push = require('./push');
        for (const a of admins) await push.notifyUser(a.id, { title: `Cosy Diary : ${subject}`, body: text.slice(0, 180), url: '/app#profile', tag: `alert-${key}` });
    } catch (e) { /* notifications indisponibles */ }
    console.warn(`Alerte administrateur — ${subject} : ${text}`);
    return true;
}

module.exports = { alertAdmin };
