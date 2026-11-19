/**
 * Nouvelle version déployée → une notification sur chaque téléphone abonné.
 * En la touchant, l'application s'ouvre et se met à jour toute seule.
 *
 * Envoyée une seule fois par version, et seulement après une minute de
 * fonctionnement : si le déploiement échoue et revient à la version
 * précédente, personne n'est prévenu à tort.
 */
const { promisePool } = require('../config/db');
const push = require('./push');
const pkg = require('../package.json');

const KEY = 'notified_version';
const DELAY_MS = Number(process.env.RELEASE_NOTIFY_DELAY_MS || 60 * 1000);

async function notifyIfNew() {
    const [rows] = await promisePool.query('SELECT value FROM app_settings WHERE name = ?', [KEY]);
    const previous = rows[0]?.value || null;
    if (previous === pkg.version) return 0;
    await promisePool.query(
        'INSERT INTO app_settings (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)',
        [KEY, pkg.version]
    );
    // Toute première installation : rien à annoncer
    if (!previous || process.env.RELEASE_NOTIFY === 'false') return 0;

    const [users] = await promisePool.query('SELECT DISTINCT user_id FROM push_subscriptions');
    let sent = 0;
    for (const { user_id: userId } of users) {
        sent += await push.notifyUser(userId, {
            title: 'Cosy Diary a été mis à jour',
            body: `La version ${pkg.version} est prête : touchez pour l'ouvrir.`,
            url: '/app',
            tag: 'app-update'
        });
    }
    console.log(`Version ${pkg.version} annoncée sur ${sent} appareil(s)`);
    return sent;
}

function start() {
    setTimeout(() => notifyIfNew().catch(e => console.warn('Annonce de version :', e.message)), DELAY_MS).unref();
}

module.exports = { start, notifyIfNew };
