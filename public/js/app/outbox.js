/* ============================================================
   Écrire sans réseau
   Un message, un souvenir ou une envie écrit hors ligne est gardé
   sur l'appareil (« en attente du réseau ») puis envoyé tout seul
   dès que la connexion revient.
   ============================================================ */

const outboxKey = () => `cosy-outbox:${state.user?.id || 'anon'}`;
let outboxFlushing = false;

function outboxList() {
    try { return JSON.parse(localStorage.getItem(outboxKey()) || '[]'); } catch (e) { return []; }
}

function outboxSave(list) {
    try { localStorage.setItem(outboxKey(), JSON.stringify(list)); } catch (e) { /* stockage plein ou indisponible */ }
    renderOutboxBanner();
}

/** L'erreur vient-elle d'une absence de réseau (et non d'un refus du serveur) ? */
function isOfflineError(err) {
    return !navigator.onLine || err?.status === 503 || /connexion impossible|hors ligne/i.test(err?.message || '');
}

function queueRequest(item) {
    const entry = { qid: `q${Date.now()}${Math.random().toString(36).slice(2, 6)}`, at: new Date().toISOString(), ...item };
    outboxSave([...outboxList(), entry]);
    return entry;
}

const queuedOf = (type) => outboxList().filter(i => i.type === type);

/** Éléments en attente, affichés comme s'ils étaient déjà là (marqués « en attente ») */
function queuedActivities() {
    return queuedOf('activity').map(i => ({ ...i.body, id: i.qid, queued: true, photos: [], author_name: state.user?.username }));
}
function queuedWishes() {
    return queuedOf('wish').map(i => ({ ...i.body, id: i.qid, queued: true, done: 0, author_name: state.user?.username }));
}
function queuedMessages() {
    return queuedOf('message').map(i => ({
        id: i.clientId, client_id: i.clientId, pending: true, queued: true, sender_id: state.user?.id,
        content: i.body.content, created_at: i.at
    }));
}

function renderOutboxBanner() {
    const banner = $('#offlineBanner');
    if (!banner) return;
    const n = outboxList().length;
    const text = banner.querySelector('span');
    if (text) {
        text.textContent = navigator.onLine
            ? `Envoi de ${plural(n, 'élément écrit hors ligne', 'éléments écrits hors ligne')}…`
            : n ? `Hors ligne : ${plural(n, 'élément sera envoyé', 'éléments seront envoyés')} au retour du réseau`
                : 'Hors ligne : affichage des dernières données enregistrées';
    }
    banner.classList.toggle('hidden', navigator.onLine && !n);
}

/** Envoie tout ce qui attend, dans l'ordre ; s'arrête au premier problème de réseau */
async function flushOutbox() {
    if (outboxFlushing || !navigator.onLine || !state.user) return;
    const items = outboxList();
    if (!items.length) { renderOutboxBanner(); return; }
    outboxFlushing = true;
    renderOutboxBanner();
    let sent = 0;
    for (const item of items) {
        try {
            const res = await api(item.path, { method: item.method, body: item.body });
            outboxSave(outboxList().filter(i => i.qid !== item.qid));
            sent++;
            if (item.type === 'message') {
                state.messages = (state.messages || []).filter(m => m.client_id !== item.clientId);
                if (res) pushMessage(res);
            }
        } catch (err) {
            if (isOfflineError(err)) break;
            // Refusé par le serveur (ex. compte délié) : inutile de réessayer
            outboxSave(outboxList().filter(i => i.qid !== item.qid));
            toast(`Non envoyé : ${err.message}`, 'error');
        }
    }
    outboxFlushing = false;
    renderOutboxBanner();
    if (sent) {
        toast(`${plural(sent, 'élément écrit hors ligne envoyé', 'éléments écrits hors ligne envoyés')}`);
        state.activities = null;
        state.wishes = null;
        state.stats = null;
        if (state.page === 'chat') renderMessages();
        refreshCurrentPage();
    }
}

window.addEventListener('online', () => setTimeout(flushOutbox, 800));
window.addEventListener('offline', renderOutboxBanner);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flushOutbox(); });
