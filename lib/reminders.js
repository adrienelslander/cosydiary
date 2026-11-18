/**
 * Rappels automatiques (notifications push) des dates importantes :
 * la veille et le jour J, à partir de 9 h (heure du serveur), une seule fois.
 */
const { promisePool } = require('../config/db');
const push = require('./push');

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const md = (dateStr) => String(dateStr).slice(5, 10);

async function alreadySent(key) {
    try {
        await promisePool.query('INSERT INTO notification_log (`key`) VALUES (?)', [key]);
        return false;
    } catch (e) {
        return true; // clé déjà présente → déjà envoyé
    }
}

async function run() {
    if (!push.isReady()) return;
    const now = new Date();
    if (now.getHours() < 9 || now.getHours() >= 22) return;

    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const tomorrow = new Date(today.getTime() + 86400000);
    const targets = [{ day: today, when: "Aujourd'hui" }, { day: tomorrow, when: 'Demain' }];

    const [users] = await promisePool.query(
        `SELECT u.id, u.username, u.birthday, u.partner_id, u.couple_id, c.couple_start_date
         FROM users u JOIN couples c ON c.id = u.couple_id
         WHERE EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = u.id)`
    );
    if (!users.length) return;

    const [allUsers] = await promisePool.query('SELECT id, username, birthday, couple_id FROM users WHERE birthday IS NOT NULL');
    const [dates] = await promisePool.query('SELECT id, couple_id, title, date, type, recurring FROM special_dates WHERE deleted_at IS NULL');

    for (const u of users) {
        const events = [];
        if (u.couple_start_date) {
            events.push({ id: 'couple', title: 'Votre anniversaire de couple', date: u.couple_start_date, recurring: true, emoji: '💕' });
        }
        const partner = allUsers.find(x => x.couple_id === u.couple_id && x.id !== u.id) || null;
        if (partner?.birthday) {
            events.push({ id: `bday${partner.id}`, title: `L'anniversaire de ${partner.username}`, date: partner.birthday, recurring: true, emoji: '🎂' });
        }
        for (const d of dates.filter(x => x.couple_id === u.couple_id)) {
            events.push({ id: `d${d.id}`, title: d.title, date: d.date, recurring: !!d.recurring, emoji: d.type === 'birthday' ? '🎂' : d.type === 'anniversary' ? '💕' : '📅' });
        }

        for (const { day, when } of targets) {
            for (const e of events) {
                const matches = e.recurring ? md(e.date) === md(iso(day)) : String(e.date).slice(0, 10) === iso(day);
                if (!matches) continue;
                // pas de rappel pour l'année même de la date (ex. date ajoutée aujourd'hui)
                if (e.recurring && String(e.date).slice(0, 4) === String(day.getFullYear())) continue;
                const key = `rem:${u.id}:${e.id}:${iso(day)}:${when === 'Demain' ? 'j-1' : 'j'}`;
                if (await alreadySent(key)) continue;
                const years = e.recurring ? day.getFullYear() - Number(String(e.date).slice(0, 4)) : 0;
                await push.notifyUser(u.id, {
                    title: `${e.emoji} ${when} : ${e.title}`,
                    body: years > 0 && e.id === 'couple' ? `${years} an${years > 1 ? 's' : ''} ensemble 💛` : 'Pensez-y 😉',
                    url: '/app#nous',
                    tag: `rem-${e.id}`
                });
            }
        }
    }

    // Nettoyage du journal (> 60 jours)
    await promisePool.query('DELETE FROM notification_log WHERE created_at < NOW() - INTERVAL 60 DAY').catch(() => {});
}

function start() {
    const tick = () => run().catch(err => console.warn('Rappels :', err.message));
    setTimeout(tick, 60 * 1000).unref();
    setInterval(tick, 30 * 60 * 1000).unref();
}

module.exports = { start, run };
