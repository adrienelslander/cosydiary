/* ============================================================
   Question du jour — dans la conversation
   Chaque jour, une carte « Question du jour » apparaît dans les
   Messages. On y répond avec le champ de saisie du chat ; la réponse
   de l'autre se dévoile une fois qu'on a répondu (ou le lendemain).
   Les questions des jours passés restent dans le fil, à leur date.
   ============================================================ */

/** Charge la question du jour et l'historique, puis redessine la conversation */
async function loadQotd() {
    if (!hasPartner()) return;
    try {
        const [today, history] = await Promise.all([api('/api/questions/today'), api('/api/questions/history')]);
        state.qotd = today;
        state.qotdHistory = history.items || [];
        if (state.page === 'chat') renderMessages();
    } catch (e) { /* la conversation reste utilisable */ }
}

/** Heure d'ancrage d'une carte : la première réponse ; aujourd'hui sans réponse → en bas du fil */
function qotdAnchor(item) {
    const times = [item.mine?.at, item.theirs?.at].filter(Boolean).map(t => new Date(t).getTime());
    if (times.length) return Math.min(...times);
    return item.isToday ? Infinity : null;
}

/** Cartes à insérer dans la conversation (seulement sur la période de messages chargée) */
function qotdTimeline(msgs) {
    if (!hasPartner()) return [];
    const oldest = state.hasMoreMessages && msgs.length ? new Date(msgs[0].created_at).getTime() : -Infinity;
    const items = [...(state.qotdHistory || []), ...(state.qotd ? [state.qotd] : [])];
    return items
        .map(item => ({ item, t: qotdAnchor(item) }))
        .filter(e => e.t !== null && e.t >= oldest)
        .map(e => ({ t: e.t, html: qotdCardHtml(e.item) }));
}

function qotdCardHtml(q) {
    const partner = partnerName();
    const editing = q.isToday && state.qotdComposing;
    let mine;
    if (q.mine) {
        mine = qotdBubble('Vous', q.mine.answer, true) +
            (q.isToday && !editing ? `<button type="button" class="link-btn qotd-edit" data-action="qotd-edit">${icon('edit', 'ic-xs')}Modifier</button>` : '');
    } else if (q.isToday) {
        mine = editing
            ? `<div class="qotd-wait">${icon('edit', 'ic-sm')}<span>Écrivez votre réponse ci-dessous…</span></div>`
            : `<button type="button" class="btn btn-primary btn-sm qotd-answer-btn" data-action="qotd-answer">${icon('chat', 'ic-sm')}Répondre</button>`;
    } else {
        mine = '<div class="qotd-wait">Vous n\'aviez pas répondu</div>';
    }
    let theirs;
    if (q.theirs) theirs = qotdBubble(partner, q.theirs.answer, false);
    else if (q.partnerAnswered) theirs = `<div class="qotd-wait qotd-locked">${icon('lock', 'ic-sm')}<span>${esc(partner)} a répondu : répondez pour découvrir sa réponse</span></div>`;
    else if (q.isToday) theirs = `<div class="qotd-wait">${icon('hourglass', 'ic-sm')}<span>${q.mine ? `En attente de la réponse de ${esc(partner)}…` : `${esc(partner)} n'a pas encore répondu`}</span></div>`;
    else theirs = `<div class="qotd-wait">${esc(partner)} n'avait pas répondu</div>`;

    return `<section class="qotd-chat ${q.isToday ? 'is-today' : ''}" aria-label="${q.isToday ? 'Question du jour' : esc(`Question du ${fmtDate(parseDate(q.day), { day: 'numeric', month: 'long', year: 'numeric' })}`)}">
        <div class="qotd-chat-head">${icon('sparkle', 'ic-sm')}<span>Question du jour</span>${q.isToday ? '' : `<time>${fmtDate(parseDate(q.day), { day: 'numeric', month: 'long' })}</time>`}</div>
        <p class="qotd-chat-q">${esc(q.question)}</p>
        <div class="qotd-answers">${mine}${theirs}</div>
    </section>`;
}

function qotdBubble(name, text, mine) {
    return `<div class="qotd-bubble ${mine ? 'mine' : ''}"><span class="qotd-who">${esc(mine ? 'Vous' : name)}</span><p>${esc(text)}</p></div>`;
}

/* ---------- Répondre avec le champ du chat ---------- */
function startQotdCompose(prefill = '') {
    if (!state.qotd) return;
    cancelReply();
    state.qotdComposing = true;
    const bar = $('#qotdCompose');
    bar.querySelector('.qc-q').textContent = state.qotd.question;
    bar.classList.remove('hidden');
    $('#chatForm').classList.add('qotd-mode');
    const input = $('#chatInput');
    input.value = prefill;
    input.placeholder = 'Votre réponse à la question du jour…';
    autoGrow();
    updateSendButton();
    renderMessages(true);
    input.focus();
}

function stopQotdCompose(clear = true) {
    state.qotdComposing = false;
    $('#qotdCompose').classList.add('hidden');
    $('#chatForm').classList.remove('qotd-mode');
    const input = $('#chatInput');
    if (clear) input.value = '';
    input.placeholder = `Écrire à ${partnerName()}…`;
    autoGrow();
    updateSendButton();
    if (state.page === 'chat') renderMessages();
}

async function submitQotdFromChat() {
    const input = $('#chatInput');
    const answer = input.value.trim();
    if (!answer) { input.focus(); return; }
    const btn = $('#chatSend');
    btn.disabled = true;
    try {
        state.qotd = await api('/api/questions/today', { method: 'POST', body: { answer } });
        stopQotdCompose(true);
        renderMessages(true);
        if (state.qotd.theirs) toast(`Découvrez la réponse de ${partnerName()} !`, 'hint');
    } catch (err) {
        toast(err.message, 'error');
    } finally {
        btn.disabled = false;
    }
}

/* ---------- Historique complet (fenêtre « Nos réponses ») ---------- */
async function openQotdHistory() {
    openModal('qotdModal');
    const list = $('#qotdHistory');
    list.innerHTML = '<div class="skeleton" style="height:120px"></div>';
    try {
        const { items } = await api('/api/questions/history');
        const all = [...(state.qotd && (state.qotd.mine || state.qotd.partnerAnswered) ? [state.qotd] : []), ...items];
        if (!all.length) {
            list.innerHTML = emptyBlock('chat', 'Aucune réponse pour l\'instant', 'Répondez à la question du jour dans les Messages : vos réponses s\'afficheront ici.', '', true);
            return;
        }
        list.innerHTML = all.map(it => qotdCardHtml({ ...it, isToday: false })).join('');
    } catch (err) {
        list.innerHTML = `<p class="muted">${esc(err.message)}</p>`;
    }
}

document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action^="qotd-"]');
    if (!a) return;
    const act = a.dataset.action;
    if (act === 'qotd-history') openQotdHistory();
    else if (act === 'qotd-answer') startQotdCompose();
    else if (act === 'qotd-edit') startQotdCompose(state.qotd?.mine?.answer || '');
    else if (act === 'qotd-cancel') stopQotdCompose(true);
});

/* ---------- Préférences de notifications (profil) ---------- */
async function loadNotifPrefs() {
    try {
        const p = await api('/api/push/prefs');
        $('#prefMemories').checked = p.memories;
        $('#prefQuestion').checked = p.question;
    } catch (e) { /* ignore */ }
}
document.addEventListener('change', async (e) => {
    const map = { prefMemories: 'memories', prefQuestion: 'question' };
    const key = map[e.target.id];
    if (!key) return;
    try {
        await api('/api/push/prefs', { method: 'PUT', body: { [key]: e.target.checked } });
        toast(e.target.checked ? 'Activé' : 'Désactivé');
    } catch (err) {
        e.target.checked = !e.target.checked;
        toast(err.message, 'error');
    }
});
