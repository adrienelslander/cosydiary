/* Cosy Diary — journal des souvenirs */
'use strict';

// ==========================================================
// Journal (activités)
// ==========================================================
async function ensureActivities(force = false) {
    // Souvenirs écrits hors ligne : affichés en tête, « en attente du réseau »
    if (!state.activities || force) state.activities = [...queuedActivities(), ...await api('/api/activities')];
    return state.activities;
}

async function loadJournal() {
    if (!state.activities) $('#journalList').innerHTML = '<div class="skeleton" style="height:140px"></div>';
    try {
        await ensureActivities(true);
        renderJournal();
        if (state.journalView === 'map') refreshJournalMap().catch(() => {});
    } catch (e) { toast(e.message, 'error'); }
}

function renderJournal() {
    const all = state.activities || [];
    const { q, year, cat } = state.journal;

    // Années disponibles
    const years = [...new Set(all.map(a => dateOnly(a.date).slice(0, 4)))].sort().reverse();
    const sel = $('#journalYear');
    sel.innerHTML = '<option value="">Année</option>' + years.map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('');

    // Catégories utilisées
    const used = new Set(all.map(a => a.category).filter(Boolean));
    $('#journalCats').innerHTML = CATEGORIES.filter(c => used.has(c.id))
        .map(c => `<button class="chip ${cat === c.id ? 'active' : ''}" data-cat="${c.id}">${catLabel(c)}</button>`).join('');

    const needle = q.trim().toLowerCase();
    const list = all.filter(a =>
        (!year || dateOnly(a.date).startsWith(year)) &&
        (!cat || a.category === cat) &&
        (!needle || [a.activite, a.lieu, a.ressenti].some(v => v && v.toLowerCase().includes(needle)))
    );

    $('#journalSub').textContent = all.length
        ? `${plural(all.length, 'souvenir')} partagé${all.length > 1 ? 's' : ''} ensemble`
        : 'Tous les moments partagés ensemble';

    if (!all.length) {
        $('#journalList').innerHTML = `<div class="card">${emptyBlock('book', 'Votre journal est vierge', 'Un dîner, une balade, un fou rire… notez-le ici.', '<button class="btn btn-primary" data-action="new-activity">Écrire le premier souvenir</button>')}</div>`;
        return;
    }
    if (!list.length) {
        $('#journalList').innerHTML = emptyBlock('search', 'Aucun résultat', 'Essayez une autre recherche.');
        return;
    }

    const groups = new Map();
    for (const a of list) {
        const key = dateOnly(a.date).slice(0, 7);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(a);
    }

    $('#journalList').innerHTML = [...groups].map(([key, items]) => `
        <section class="timeline-month">
            <div class="month-head"><h2>${fmtDate(`${key}-01`, { month: 'long', year: 'numeric' })}</h2><span class="count">${plural(items.length, 'souvenir')}</span></div>
            <div class="activity-list">${items.map(activityCard).join('')}</div>
        </section>`).join('');
}

/** Carte d'un souvenir. Sur l'accueil (menu: false) : lecture seule, sans actions de suppression. */
function activityCard(a, { menu = true } = {}) {
    const d = parseDate(dateOnly(a.date));
    const c = CAT[a.category];
    const mood = moodHearts(a.mood);
    const meta = [
        a.heure ? `<span>${icon('clock', 'ic-sm')}${fmtTime(a.heure)}</span>` : '',
        a.lieu ? `<span class="meta-place" title="${esc(a.lieu)}">${icon('pin', 'ic-sm')}<span>${esc(a.lieu)}</span></span>` : ''
    ].join('');
    const long = (a.ressenti || '').length > 160 || (a.activite || '').length > 70;
    if (a.queued) menu = false;
    return `<article class="activity ${a.queued ? 'is-queued' : ''}" id="activity-${a.id}" ${a.queued ? '' : `data-action="open-activity" data-id="${a.id}"`} tabindex="0" aria-label="${esc(a.activite)}">
        <div class="activity-day"><span class="d">${d.getDate()}</span><span class="m">${d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')}</span></div>
        <div class="activity-body">
            <div class="activity-top">
                <h3 class="activity-title" title="${esc(a.activite)}">${esc(a.activite)}</h3>
                ${menu ? `<div class="menu-wrap">
                    <button class="icon-btn" data-action="toggle-menu" aria-label="Options" style="width:32px;height:32px;margin:-4px -6px 0 0">${icon('more', 'ic-sm')}</button>
                    <div class="menu">
                        <button data-action="edit-activity" data-id="${a.id}">${icon('edit', 'ic-sm')}Modifier</button>
                        <button class="danger" data-action="delete-activity" data-id="${a.id}">${icon('trash', 'ic-sm')}Mettre à la corbeille</button>
                    </div>
                </div>` : ''}
            </div>
            ${a.queued ? `<span class="queued-badge">${icon('clock', 'ic-xs')}En attente du réseau</span>` : ''}
            ${meta ? `<div class="activity-meta">${meta}</div>` : ''}
            ${a.ressenti ? `<p class="activity-text">${esc(a.ressenti)}</p>` : ''}
            ${long ? '<span class="read-more">Lire la suite</span>' : ''}
            ${a.photos?.length ? `<div class="activity-photos">${a.photos.slice(0, 6).map((ph, i) => `
                <button data-action="open-photo" data-id="${ph.id}" data-scope="activity" data-activity="${a.id}" aria-label="Photo">
                    <img src="${thumbUrl(ph)}" alt="" loading="lazy">${i === 5 && a.photos.length > 6 ? `<span class="more">+${a.photos.length - 5}</span>` : ''}
                </button>`).join('')}</div>` : ''}
            <div class="activity-foot">
                <span>${c ? `<span class="tag">${catLabel(c)}</span>` : ''}${mood}</span>
                ${a.author_name ? `<span class="by">par ${esc(a.author_name)}</span>` : ''}
            </div>
        </div>
    </article>`;
}

// ---------- Vue détaillée (lecture) ----------
function openActivityView(id) {
    const a = state.activities?.find(x => x.id === id);
    if (!a) return;
    const c = CAT[a.category];
    $('#avDate').textContent = fmtDate(dateOnly(a.date), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    $('#avTitle').textContent = a.activite;
    $('#avMeta').innerHTML = [
        a.heure ? `<span>${icon('clock', 'ic-sm')}${fmtTime(a.heure)}</span>` : '',
        a.lieu ? `<span>${icon('pin', 'ic-sm')}${esc(a.lieu)}</span>` : '',
        c ? `<span class="tag">${catLabel(c)}</span>` : '',
        moodHearts(a.mood)
    ].join('');
    $('#avText').textContent = a.ressenti || '';
    $('#avText').classList.toggle('hidden', !a.ressenti);
    $('#avPhotos').innerHTML = (a.photos || []).map(ph => `
        <button data-action="open-photo" data-id="${ph.id}" data-scope="activity" data-activity="${a.id}" aria-label="Photo"><img src="${thumbUrl(ph)}" alt="" loading="lazy"></button>`).join('');
    $('#avBy').textContent = a.author_name ? `Ajouté par ${a.author_name}` : '';
    $('#activityView').dataset.id = a.id;
    $('#avReact').innerHTML = a.queued ? '' : reactBarHtml('activity', a.id, a.reactions || []);
    openModal('activityView');
}

$('#avEdit')?.addEventListener('click', () => {
    const id = Number($('#activityView').dataset.id);
    closeModal('activityView');
    openActivityModal(id);
});
$('#avAddPhotos')?.addEventListener('click', () => {
    const id = Number($('#activityView').dataset.id);
    closeModal('activityView');
    openUploadModal({ activityId: id });
});
$('#avDelete')?.addEventListener('click', () => {
    const id = Number($('#activityView').dataset.id);
    closeModal('activityView');
    deleteActivity(id);
});

function renderMoodPicker(value) {
    $('#acMood').innerHTML = [1, 2, 3, 4, 5].map(n =>
        `<button type="button" data-mood="${n}" class="${value >= n ? 'on' : ''}" aria-label="${n} cœur${n > 1 ? 's' : ''}">${icon('heart-fill')}</button>`).join('');
    $('#acMood').dataset.value = value || '';
}

function renderCatPicker(value) {
    $('#acCats').innerHTML = CATEGORIES.map(c =>
        `<button type="button" class="chip ${value === c.id ? 'active' : ''}" data-cat="${c.id}">${catLabel(c)}</button>`).join('');
    $('#acCats').dataset.value = value || '';
}

$('#acMood')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mood]');
    if (!b) return;
    const n = Number(b.dataset.mood);
    renderMoodPicker(Number($('#acMood').dataset.value) === n ? 0 : n);
});
$('#acCats')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    renderCatPicker($('#acCats').dataset.value === b.dataset.cat ? '' : b.dataset.cat);
});

function openActivityModal(id) {
    const a = id ? state.activities?.find(x => x.id === id) : null;
    $('#activityModalTitle').textContent = a ? 'Modifier le souvenir' : 'Nouveau souvenir';
    $('#acId').value = a?.id || '';
    $('#acTitle').value = a?.activite || '';
    $('#acDate').value = a ? dateOnly(a.date) : isoDate(today());
    $('#acTime').value = a?.heure ? a.heure.substring(0, 5) : '';
    $('#acPlace').value = a?.lieu || '';
    $('#acText').value = a?.ressenti || '';
    $('#acError').textContent = '';
    renderMoodPicker(a?.mood || 0);
    renderCatPicker(a?.category || '');
    renderActivityPhotos(a);
    openModal('activityModal');
}

function renderActivityPhotos(a) {
    $('#acPhotosField').classList.toggle('hidden', !a);
    if (!a) return;
    $('#acPhotos').innerHTML = (a.photos || []).map(ph => `
        <div class="thumb"><img src="${thumbUrl(ph)}" alt="">
            <button type="button" data-unlink-photo="${ph.id}" aria-label="Retirer du souvenir">${icon('x')}</button></div>`).join('')
        + `<button type="button" class="add" id="acAddPhotos" aria-label="Ajouter des photos">${icon('plus')}</button>`;
}

$('#acPhotos')?.addEventListener('click', async (e) => {
    const id = Number($('#acId').value);
    if (e.target.closest('#acAddPhotos')) {
        closeModal('activityModal');
        openUploadModal({ activityId: id });
        return;
    }
    const un = e.target.closest('[data-unlink-photo]');
    if (!un) return;
    try {
        await api(`/api/photos/${un.dataset.unlinkPhoto}`, { method: 'PUT', body: { activityId: null } });
        const a = state.activities.find(x => x.id === id);
        a.photos = a.photos.filter(p => p.id !== Number(un.dataset.unlinkPhoto));
        renderActivityPhotos(a);
        state.photos = null;
        if (state.page === 'journal') renderJournal();
    } catch (err) { toast(err.message, 'error'); }
});

async function saveActivity(e) {
    e.preventDefault();
    const id = $('#acId').value;
    const body = {
        activite: $('#acTitle').value.trim(),
        date: $('#acDate').value,
        heure: $('#acTime').value || null,
        lieu: $('#acPlace').value.trim() || null,
        ressenti: $('#acText').value.trim() || null,
        mood: Number($('#acMood').dataset.value) || null,
        category: $('#acCats').dataset.value || null
    };
    if (!body.activite || !body.date) {
        $('#acError').textContent = 'Indiquez au moins un titre et une date.';
        return;
    }
    const btn = $('#acSave');
    btn.disabled = true;
    try {
        await api(id ? `/api/activities/${id}` : '/api/activities', { method: id ? 'PUT' : 'POST', body });
        closeModal('activityModal');
        toast(id ? 'Souvenir modifié' : 'Souvenir ajouté');
        await ensureActivities(true);
        state.stats = null;
        if (state.page === 'journal') renderJournal();
        if (state.page === 'home') loadHome();
    } catch (err) {
        if (!id && isOfflineError(err)) {
            // Hors ligne : gardé sur l'appareil, envoyé au retour du réseau
            queueRequest({ type: 'activity', path: '/api/activities', method: 'POST', body });
            closeModal('activityModal');
            toast('Hors ligne : le souvenir sera envoyé dès le retour du réseau', 'hint');
            state.activities = [...queuedActivities().slice(-1), ...(state.activities || []).filter(a => !a.queued), ...queuedActivities().slice(0, -1)];
            if (state.page === 'journal') renderJournal();
        } else $('#acError').textContent = err.message;
    } finally {
        btn.disabled = false;
    }
}

async function deleteActivity(id) {
    const a = state.activities?.find(x => x.id === id);
    if (!(await confirmDialog({ title: 'Supprimer ce souvenir ?', text: `« ${a?.activite || ''} » ira dans la corbeille (restaurable 30 jours).` }))) return;
    try {
        await api(`/api/activities/${id}`, { method: 'DELETE' });
        state.activities = (state.activities || []).filter(x => x.id !== id);
        trashedToast('Souvenir supprimé', 'activity', id, () => { state.activities = null; showPage(state.page); });
        if (state.page === 'journal') renderJournal();
        if (state.page === 'home') loadHome();
    } catch (err) { toast(err.message, 'error'); }
}
