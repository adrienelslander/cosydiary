/* Cosy Diary — nos envies */
'use strict';

// ==========================================================
// Nos envies
// ==========================================================
async function ensureWishes(force = false) {
    if (!state.wishes || force) state.wishes = [...queuedWishes(), ...await api('/api/wishes')];
    return state.wishes;
}

async function loadWishes() {
    if (!state.wishes) $('#wishList').innerHTML = '<div class="skeleton" style="height:120px"></div>';
    try {
        await ensureWishes(true);
        renderWishes();
    } catch (e) { toast(e.message, 'error'); }
}

function wishRow(w) {
    const c = CAT[w.category];
    const meta = [
        c ? `<span class="wish-cat">${catLabel(c)}</span>` : '',
        w.done && w.done_at ? `<span>réalisée le ${fmtDate(dateOnly(w.done_at))}</span>` : (w.author_name ? `<span>idée de ${esc(w.author_name)}</span>` : ''),
        w.done && w.activity_id ? `<a href="#journal" data-nav="journal">voir le souvenir</a>` : ''
    ].filter(Boolean).join('');
    if (w.queued) {
        return `<div class="wish is-queued"><span class="wish-check" aria-hidden="true"></span><div class="wish-body"><div class="wish-title">${esc(w.title)}</div>
            <div class="wish-meta"><span class="queued-badge">${icon('clock', 'ic-xs')}En attente du réseau</span></div></div></div>`;
    }
    return `<div class="wish ${w.done ? 'done' : ''}">
        <button class="wish-check" data-action="toggle-wish" data-id="${w.id}" aria-label="${w.done ? 'Marquer comme à faire' : 'Marquer comme réalisée'}">${icon('check', 'ic-sm')}</button>
        <div class="wish-body">
            <div class="wish-title">${esc(w.title)}</div>
            ${meta ? `<div class="wish-meta">${meta}</div>` : ''}
        </div>
        <div class="menu-wrap">
            <button class="icon-btn" data-action="toggle-menu" aria-label="Options">${icon('more', 'ic-sm')}</button>
            <div class="menu">
                ${w.done ? '' : `<button data-action="edit-wish" data-id="${w.id}">${icon('edit', 'ic-sm')}Modifier</button>`}
                <button class="danger" data-action="delete-wish" data-id="${w.id}">${icon('trash', 'ic-sm')}Supprimer</button>
            </div>
        </div>
    </div>`;
}

function renderWishes() {
    const all = state.wishes || [];
    const todo = all.filter(w => !w.done);
    const done = all.filter(w => w.done);
    $('#wishesSub').textContent = all.length
        ? `${plural(todo.length, 'envie')} à vivre · ${plural(done.length, 'réalisée', 'réalisées')}`
        : 'Voyages, restos, expériences… notre liste de choses à vivre à deux.';
    if (!all.length) {
        $('#wishList').innerHTML = `<div class="card">${emptyBlock('sparkle', 'Votre liste est vide', 'Un voyage, un resto, une expérience… notez vos rêves à deux, puis cochez-les quand vous les vivez !')}</div>`;
        return;
    }
    $('#wishList').innerHTML = `
        <section class="wish-section"><h2>À vivre <span class="count">${todo.length}</span></h2>
            <div class="wish-list">${todo.length ? todo.map(wishRow).join('') : '<p class="muted">Tout est réalisé, bravo !</p>'}</div></section>
        ${done.length ? `<section class="wish-section"><h2>Réalisées <span class="count">${done.length}</span></h2>
            <div class="wish-list">${done.map(wishRow).join('')}</div></section>` : ''}`;
}

function bindWishes() {
    $('#wishCat').innerHTML = '<option value="">Catégorie</option>' + CATEGORIES.map(c => `<option value="${c.id}">${c.label}</option>`).join('');
    $('#wishForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const title = $('#wishTitle').value.trim();
        if (!title) return $('#wishTitle').focus();
        const body = { title, category: $('#wishCat').value || null };
        const editing = state.editingWish;
        try {
            await api(editing ? `/api/wishes/${editing}` : '/api/wishes', { method: editing ? 'PUT' : 'POST', body });
            $('#wishTitle').value = '';
            $('#wishCat').value = '';
            setWishEditing(null);
            toast(editing ? 'Envie modifiée' : 'Envie ajoutée');
            await ensureWishes(true);
            renderWishes();
        } catch (err) {
            if (!editing && isOfflineError(err)) {
                // Hors ligne : gardée sur l'appareil, envoyée au retour du réseau
                queueRequest({ type: 'wish', path: '/api/wishes', method: 'POST', body });
                $('#wishTitle').value = '';
                $('#wishCat').value = '';
                state.wishes = [...queuedWishes(), ...(state.wishes || []).filter(w => !w.queued)];
                renderWishes();
                toast('Hors ligne : l\'envie sera envoyée dès le retour du réseau', 'hint');
            } else toast(err.message, 'error');
        }
    });
    $('#wishDoneForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = Number($('#wdId').value);
        try {
            await api(`/api/wishes/${id}/complete`, { method: 'POST', body: { date: $('#wdDate').value, createActivity: $('#wdCreate').checked } });
            closeModal('wishDoneModal');
            toast($('#wdCreate').checked ? 'Bravo ! Le souvenir est ajouté au journal' : 'Bravo !');
            state.activities = state.stats = null;
            await ensureWishes(true);
            renderWishes();
        } catch (err) { toast(err.message, 'error'); }
    });
}

function setWishEditing(id) {
    state.editingWish = id;
    $('#wishForm button[type=submit]').innerHTML = id ? `${icon('check', 'ic-sm')}Enregistrer` : `${icon('plus', 'ic-sm')}Ajouter`;
}

function editWish(id) {
    const w = state.wishes.find(x => x.id === id);
    if (!w) return;
    $('#wishTitle').value = w.title;
    $('#wishCat').value = w.category || '';
    setWishEditing(id);
    $('#wishTitle').focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function toggleWish(id) {
    const w = state.wishes.find(x => x.id === id);
    if (!w) return;
    if (!w.done) {
        $('#wdId').value = id;
        $('#wdTitle').textContent = `« ${w.title} »`;
        $('#wdDate').value = isoDate(today());
        $('#wdCreate').checked = true;
        openModal('wishDoneModal');
        return;
    }
    if (w.activity_id) {
        const ok = await confirmDialog({
            title: 'Remettre cette envie « à vivre » ?',
            text: 'Le souvenir déjà ajouté au journal sera conservé.',
            ok: 'Remettre à vivre'
        });
        if (!ok) return;
    }
    try {
        await api(`/api/wishes/${id}`, { method: 'PUT', body: { done: false } });
        await ensureWishes(true);
        renderWishes();
    } catch (err) { toast(err.message, 'error'); }
}

async function deleteWish(id) {
    const w = (state.wishes || []).find(x => x.id === id);
    try {
        await api(`/api/wishes/${id}`, { method: 'DELETE' });
        state.wishes = (state.wishes || []).filter(x => x.id !== id);
        renderWishes();
        trashedToast(`« ${w?.title || 'Envie'} » supprimée`, 'wish', id, async () => { await ensureWishes(true); renderWishes(); });
    } catch (err) { toast(err.message, 'error'); }
}
