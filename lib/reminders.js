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
        `SELECT u.id, u.username, u.birthday, u.partner_id, u.couple_id, u.notify_memories, u.notify_question, c.couple_start_date
         FROM users u JOIN couples c ON c.id = u.couple_id
         WHERE EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = u.id)`
    );
    if (!users.length) return;

    const [allUsers] = await promisePool.query('SELECT id, username, birthday, couple_id FROM users WHERE birthday IS NOT NULL');
    const [dates] = await promisePool.query('SELECT id, couple_id, title, date, type, recurring FROM special_dates WHERE deleted_at IS NULL');

    for (const u of users) {
        const events = [];
        if (u.couple_start_date) {
            events.push({ id: 'couple', title: 'Votre anniversaire de couple', date: u.couple_start_date, recurring: true });
        }
        const partner = allUsers.find(x => x.couple_id === u.couple_id && x.id !== u.id) || null;
        if (partner?.birthday) {
            events.push({ id: `bday${partner.id}`, title: `L'anniversaire de ${partner.username}`, date: partner.birthday, recurring: true });
        }
        for (const d of dates.filter(x => x.couple_id === u.couple_id)) {
            events.push({ id: `d${d.id}`, title: d.title, date: d.date, recurring: !!d.recurring });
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
                    title: `${when} : ${e.title}`,
                    body: years > 0 && e.id === 'couple' ? `${years} an${years > 1 ? 's' : ''} ensemble` : 'Pensez-y !',
                    url: '/app#nous',
                    tag: `rem-${e.id}`
                });
            }
        }
    }

    // Souvenirs du jour (« il y a un an… ») et rappel de la question du jour
    for (const u of users) {
        if (u.notify_memories) await memoriesOfTheDay(u, today).catch(e => console.warn('Souvenirs du jour :', e.message));
        if (u.notify_question && now.getHours() >= 19 && u.partner_id) await questionNudge(u, today).catch(e => console.warn('Question du jour :', e.message));
    }

    // Nettoyage du journal (> 60 jours)
    await promisePool.query('DELETE FROM notification_log WHERE created_at < NOW() - INTERVAL 60 DAY').catch(() => {});
}

const yearsAgo = (n) => (n === 1 ? 'Il y a un an' : `Il y a ${n} ans`);

/** Un souvenir (ou des photos) de la même date, les années précédentes */
async function memoriesOfTheDay(u, today) {
    const key = `mem:${u.id}:${iso(today)}`;
    const mmdd = iso(today).slice(5);
    const year = today.getFullYear();
    const [acts] = await promisePool.query(
        `SELECT id, activite, date, mood FROM activities
         WHERE couple_id = ? AND deleted_at IS NULL AND DATE_FORMAT(date, '%m-%d') = ? AND YEAR(date) < ?
         ORDER BY mood DESC, date ASC`,
        [u.couple_id, mmdd, year]
    );
    const [[ph]] = await promisePool.query(
        `SELECT COUNT(*) AS n, MIN(YEAR(taken_at)) AS first FROM photos
         WHERE couple_id = ? AND deleted_at IS NULL AND taken_at IS NOT NULL
           AND DATE_FORMAT(taken_at, '%m-%d') = ? AND YEAR(taken_at) < ?`,
        [u.couple_id, mmdd, year]
    );
    const photos = Number(ph.n);
    if (!acts.length && !photos) return;
    if (await alreadySent(key)) return;
    let title;
    let body;
    if (acts.length) {
        const a = acts[0];
        title = `${yearsAgo(year - Number(String(a.date).slice(0, 4)))} : ${a.activite}`;
        const more = [acts.length > 1 ? `${acts.length - 1} autre${acts.length > 2 ? 's' : ''} souvenir${acts.length > 2 ? 's' : ''}` : '', photos ? `${photos} photo${photos > 1 ? 's' : ''}` : ''].filter(Boolean);
        body = more.length ? `Et ${more.join(' et ')} de ce jour-là. Touchez pour les revivre.` : 'Touchez pour revivre ce souvenir.';
    } else {
        title = `${yearsAgo(year - Number(ph.first))}, ce jour-là`;
        body = `${photos} photo${photos > 1 ? 's' : ''} à revoir ensemble.`;
    }
    await push.notifyUser(u.id, { title, body, url: '/app#home', tag: 'memories' });
}

/** En soirée : rappeler la question du jour à qui n'y a pas encore répondu */
async function questionNudge(u, today) {
    const day = iso(today);
    const [[mine]] = await promisePool.query('SELECT COUNT(*) AS n FROM question_answers WHERE couple_id = ? AND day = ? AND user_id = ?', [u.couple_id, day, u.id]);
    if (Number(mine.n)) return;
    if (await alreadySent(`q:${u.id}:${day}`)) return;
    const [[theirs]] = await promisePool.query('SELECT COUNT(*) AS n FROM question_answers WHERE couple_id = ? AND day = ? AND user_id <> ?', [u.couple_id, day, u.id]);
    const { pickQuestion } = require('./questions');
    await push.notifyUser(u.id, {
        title: Number(theirs.n) ? 'Votre moitié a répondu à la question du jour' : 'La question du jour',
        body: await pickQuestion(promisePool, u.couple_id, day),
        url: '/app#home',
        tag: 'question'
    });
}

function start() {
    const tick = () => run().catch(err => console.warn('Rappels :', err.message));
    setTimeout(tick, 60 * 1000).unref();
    setInterval(tick, 30 * 60 * 1000).unref();
}

module.exports = { start, run, memoriesOfTheDay, questionNudge };
