/* ============================================================
   Question du jour (accueil) + historique de vos réponses
   La réponse de votre moitié se dévoile une fois que vous avez
   répondu à votre tour.
   ============================================================ */

async function loadQotd() {
    const card = $('#qotdCard');
    if (!hasPartner()) { card.classList.add('hidden'); return; }
    try {
        state.qotd = await api('/api/questions/today');
        renderQotd();
    } catch (e) { card.classList.add('hidden'); }
}

function renderQotd() {
    const q = state.qotd;
    const card = $('#qotdCard');
    if (!q) { card.classList.add('hidden'); return; }
    card.classList.remove('hidden');
    $('#qotdQuestion').textContent = q.question;
    const partner = partnerName();
    const box = $('#qotdBody');
    const field = $('#qotdAnswer');
    // Ne pas effacer une réponse en cours d'écriture (mise à jour en direct)
    if (field && (document.activeElement === field || field.value.trim()) && !q.mine) {
        const hint = $('#qotdHint');
        if (hint) hint.innerHTML = qotdHint(q, partner);
        return;
    }
    if (!q.mine || state.qotdEditing) {
        box.innerHTML = `
            <form class="qotd-form" id="qotdForm">
                <label class="sr-only" for="qotdAnswer">Votre réponse</label>
                <textarea class="textarea" id="qotdAnswer" rows="2" maxlength="2000" placeholder="Votre réponse…">${q.mine ? esc(q.mine.answer) : ''}</textarea>
                <div class="qotd-foot">
                    <span class="qotd-hint" id="qotdHint">${qotdHint(q, partner)}</span>
                    ${state.qotdEditing ? '<button type="button" class="btn btn-ghost btn-sm" data-action="qotd-cancel">Annuler</button>' : ''}
                    <button type="submit" class="btn btn-primary btn-sm">${icon('send', 'ic-sm')}${q.mine ? 'Enregistrer' : 'Répondre'}</button>
                </div>
            </form>`;
        return;
    }
    box.innerHTML = `<div class="qotd-answers">
        ${qotdBubble(state.user.username || 'Vous', q.mine.answer, true)}
        ${q.theirs
            ? qotdBubble(partner, q.theirs.answer, false)
            : `<div class="qotd-wait">${icon('hourglass', 'ic-sm')}<span>En attente de la réponse de ${esc(partner)}…</span></div>`}
    </div>
    <button type="button" class="link-btn qotd-edit" data-action="qotd-edit">${icon('edit', 'ic-sm')}Modifier ma réponse</button>`;
}

function qotdHint(q, partner) {
    return q.partnerAnswered
        ? `${icon('lock', 'ic-xs')}${esc(partner)} a répondu : répondez pour découvrir sa réponse`
        : `${esc(partner)} découvrira votre réponse en répondant à son tour`;
}

function qotdBubble(name, text, mine) {
    return `<div class="qotd-bubble ${mine ? 'mine' : ''}"><span class="qotd-who">${esc(mine ? 'Vous' : name)}</span><p>${esc(text)}</p></div>`;
}

async function submitQotd(e) {
    e.preventDefault();
    const field = $('#qotdAnswer');
    const answer = field.value.trim();
    if (!answer) { field.focus(); return; }
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
        state.qotd = await api('/api/questions/today', { method: 'POST', body: { answer } });
        state.qotdEditing = false;
        field.value = '';
        renderQotd();
        toast(state.qotd.theirs ? `Réponse envoyée : découvrez celle de ${partnerName()} !` : 'Réponse envoyée');
    } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
    }
}

/* ---------- Historique ---------- */
async function openQotdHistory() {
    openModal('qotdModal');
    const list = $('#qotdHistory');
    list.innerHTML = '<div class="skeleton" style="height:120px"></div>';
    try {
        const { items } = await api('/api/questions/history');
        const all = [...(state.qotd && (state.qotd.mine || state.qotd.partnerAnswered) ? [state.qotd] : []), ...items];
        if (!all.length) {
            list.innerHTML = emptyBlock('chat', 'Aucune réponse pour l\'instant', 'Répondez à la question du jour : vos réponses s\'afficheront ici.', '', true);
            return;
        }
        const partner = partnerName();
        list.innerHTML = all.map(it => `
            <article class="qotd-item">
                <div class="qotd-item-head"><time>${it.isToday ? 'Aujourd\'hui' : fmtDate(parseDate(it.day), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</time></div>
                <h3>${esc(it.question)}</h3>
                <div class="qotd-answers">
                    ${it.mine ? qotdBubble('Vous', it.mine.answer, true) : '<div class="qotd-wait">Vous n\'aviez pas répondu</div>'}
                    ${it.theirs ? qotdBubble(partner, it.theirs.answer, false)
                        : it.partnerAnswered ? `<div class="qotd-wait">${icon('lock', 'ic-sm')}Répondez pour découvrir la réponse de ${esc(partner)}</div>`
                            : `<div class="qotd-wait">${esc(partner)} n'avait pas répondu</div>`}
                </div>
            </article>`).join('');
    } catch (err) {
        list.innerHTML = `<p class="muted">${esc(err.message)}</p>`;
    }
}

document.addEventListener('submit', (e) => { if (e.target.id === 'qotdForm') submitQotd(e); });
document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action^="qotd-"]');
    if (!a) return;
    const act = a.dataset.action;
    if (act === 'qotd-history') openQotdHistory();
    else if (act === 'qotd-edit') { state.qotdEditing = true; renderQotd(); $('#qotdAnswer')?.focus(); }
    else if (act === 'qotd-cancel') { state.qotdEditing = false; $('#qotdAnswer').value = ''; renderQotd(); }
});
// Ctrl/Cmd + Entrée pour envoyer
document.addEventListener('keydown', (e) => {
    if (e.target.id === 'qotdAnswer' && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('#qotdForm').requestSubmit();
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
