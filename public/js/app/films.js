/* ============================================================
   Nos films (dans « Envies ») — idée d'Hannah
   Une liste de films à regarder, qu'on remplit soi-même (recherche
   avec affiches TMDB quand c'est configuré). Une fois vu, on le
   coche : une fenêtre s'ouvre pour donner sa note sur 5 étoiles et
   un commentaire. Chacun note de son côté.
   ============================================================ */

const film = { searchTimer: null, results: [], active: -1, tmdb: false };
const posterUrl = (f) => (f.poster ? `/uploads/${f.poster}` : null);

async function ensureFilms(force = false) {
    if (!state.films || force) {
        const data = await api('/api/films');
        state.films = data.films;
        film.tmdb = data.tmdb;
    }
    return state.films;
}

async function loadFilms() {
    if (!state.films) $('#filmList').innerHTML = '<div class="skeleton" style="height:180px"></div>';
    try {
        await ensureFilms(true);
        renderFilms();
    } catch (e) { toast(e.message, 'error'); }
}

function filmStars(n, cls = '') {
    return `<span class="stars ${cls}" role="img" aria-label="${n} étoile${n > 1 ? 's' : ''} sur 5">${[1, 2, 3, 4, 5].map(i => icon(i <= n ? 'star-fill' : 'wish', i <= n ? 'on' : '')).join('')}</span>`;
}

function filmPoster(f, size = '') {
    const url = posterUrl(f);
    return url
        ? `<img class="film-poster ${size}" src="${url}" alt="" loading="lazy">`
        : `<span class="film-poster film-poster-empty ${size}" aria-hidden="true">${icon('film')}<b>${esc(f.title.slice(0, 1).toUpperCase())}</b></span>`;
}

function renderFilms() {
    const all = state.films || [];
    const todo = all.filter(f => !f.watched);
    const seen = all.filter(f => f.watched);
    $('#filmsSub').textContent = all.length
        ? `${plural(todo.length, 'film à voir', 'films à voir')} · ${plural(seen.length, 'vu', 'vus')}`
        : 'Les films qu\'on veut voir, et ceux qu\'on a aimés (ou pas).';
    $('#filmTitle').placeholder = film.tmdb ? 'Rechercher un film…' : 'Titre du film…';
    if (!all.length) {
        $('#filmList').innerHTML = emptyBlock('film', 'Aucun film pour l\'instant', 'Ajoutez les films que vous voulez regarder ensemble : vous les cocherez une fois vus, avec une note.');
        return;
    }
    const me = state.user.id;
    const todoCards = todo.map(f => `
        <article class="film-card" data-film="${f.id}">
            <div class="film-card-media">${filmPoster(f)}
                <button class="film-seen-btn" type="button" data-action="film-watched" data-id="${f.id}" aria-label="« ${esc(f.title)} » : vu ! Le cocher et le noter">${icon('check', 'ic-sm')}<span>Vu</span></button>
            </div>
            <div class="film-card-body">
                <h3><button type="button" class="film-open" data-action="film-open" data-id="${f.id}" title="${esc(f.title)}" aria-label="Fiche du film « ${esc(f.title)} »">${esc(f.title)}</button></h3>
                <p>${[f.year, f.author_name && `proposé par ${esc(f.author_name)}`].filter(Boolean).join(' · ')}</p>
            </div>
            ${filmMenu(f)}
        </article>`).join('');
    const seenCards = seen.map(f => {
        const mine = f.ratings.find(r => r.userId === me);
        const avg = f.ratings.length ? f.ratings.reduce((s, r) => s + r.rating, 0) / f.ratings.length : 0;
        return `<article class="film-card film-card-seen" data-film="${f.id}">
            <div class="film-card-media">${filmPoster(f)}
                ${avg ? `<span class="film-avg on-poster" title="Moyenne de vos notes">${icon('star-fill', 'ic-sm')}${avg.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}</span>` : ''}
            </div>
            <div class="film-card-body">
                <h3><button type="button" class="film-open" data-action="film-open" data-id="${f.id}" title="${esc(f.title)}" aria-label="Fiche du film « ${esc(f.title)} »">${esc(f.title)}</button></h3>
                <p>${[f.year, f.watched_at && `vu le ${fmtDate(dateOnly(f.watched_at), { day: 'numeric', month: 'short', year: 'numeric' })}`].filter(Boolean).join(' · ')}</p>
                <div class="film-ratings">${f.ratings.map(r => `
                    <div class="film-rating"><span class="who">${esc(r.userId === me ? 'Vous' : r.name)}</span>${filmStars(r.rating)}${r.comment ? `<p>${esc(r.comment)}</p>` : ''}</div>`).join('')}
                    ${!mine ? `<button class="btn btn-secondary btn-sm" type="button" data-action="film-rate" data-id="${f.id}">${icon('wish', 'ic-sm')}Donner ma note</button>` : ''}
                </div>
            </div>
            ${filmMenu(f)}
        </article>`;
    }).join('');
    const rail = (id, label, cards) => `<div class="film-rail" id="${id}" tabindex="0" role="region" aria-label="${label}">${cards}</div>`;
    const railHead = (title, n, id) => `<div class="film-rail-head"><h2>${title} <span class="count">${n}</span></h2>
        <div class="rail-nav"><button class="icon-btn" type="button" data-rail="${id}" data-dir="-1" aria-label="Défiler vers la gauche">${icon('left', 'ic-sm')}</button><button class="icon-btn" type="button" data-rail="${id}" data-dir="1" aria-label="Défiler vers la droite">${icon('right', 'ic-sm')}</button></div></div>`;
    $('#filmList').innerHTML = `
        <section class="film-section">${railHead('À voir', todo.length, 'railTodo')}
            ${todo.length ? rail('railTodo', 'Films à voir', todoCards) : '<p class="muted">Tout est vu ! Ajoutez de nouveaux films.</p>'}
        </section>
        ${seen.length ? `<section class="film-section">${railHead('Vus', seen.length, 'railSeen')}${rail('railSeen', 'Films vus', seenCards)}</section>` : ''}`;
    $$('#filmList .film-rail').forEach(updateRailNav);
}

/* ---------- Carrousels ---------- */
function updateRailNav(r) {
    const max = r.scrollWidth - r.clientWidth - 2;
    $$(`[data-rail="${r.id}"]`).forEach(b => {
        b.disabled = Number(b.dataset.dir) < 0 ? r.scrollLeft <= 2 : r.scrollLeft >= max;
    });
}
document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rail]');
    if (b) {
        const r = document.getElementById(b.dataset.rail);
        if (r) r.scrollBy({ left: Number(b.dataset.dir) * r.clientWidth * 0.85, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        return;
    }
    // Menu « ⋯ » d'une carte dans un carrousel : affiché par-dessus (sinon coupé par le défilement)
    const t = e.target.closest('.film-rail [data-action="toggle-menu"]');
    if (!t) return;
    const menu = t.nextElementSibling;
    if (!menu?.classList.contains('open')) return;
    const rect = t.getBoundingClientRect();
    menu.classList.add('floating');
    menu.style.top = `${Math.round(rect.bottom + 6)}px`;
    menu.style.left = `${Math.round(Math.max(8, Math.min(rect.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8)))}px`;
});
document.addEventListener('scroll', (e) => {
    const r = e.target.closest?.('.film-rail');
    if (!r) return;
    updateRailNav(r);
    $$('.menu.open.floating', r).forEach(m => m.classList.remove('open'));
}, { capture: true, passive: true });

function filmMenu(f) {
    const mine = f.watched && f.ratings?.some(r => r.userId === state.user.id);
    return `<div class="menu-wrap">
        <button class="icon-btn" data-action="toggle-menu" aria-label="Options du film">${icon('more', 'ic-sm')}</button>
        <div class="menu">
            ${mine ? `<button data-action="film-rate" data-id="${f.id}">${icon('edit', 'ic-sm')}Modifier ma note</button>` : ''}
            ${f.watched ? `<button data-action="film-unwatch" data-id="${f.id}">${icon('left', 'ic-sm')}Remettre « à voir »</button>` : ''}
            <button class="danger" data-action="film-delete" data-id="${f.id}">${icon('trash', 'ic-sm')}Mettre à la corbeille</button>
        </div>
    </div>`;
}

/* ---------- Ajouter : recherche avec affiches ---------- */
function closeFilmResults() {
    $('#filmResults').classList.add('hidden');
    $('#filmTitle').setAttribute('aria-expanded', 'false');
    film.active = -1;
}

function renderFilmResults() {
    const box = $('#filmResults');
    if (!film.results.length) { closeFilmResults(); return; }
    box.innerHTML = film.results.map((r, i) => `
        <button type="button" class="film-result ${i === film.active ? 'active' : ''}" role="option" aria-selected="${i === film.active}" data-index="${i}">
            ${r.posterPath ? `<img src="/api/films/thumb/${encodeURIComponent(r.posterPath.replace(/^\//, ''))}" alt="" loading="lazy">` : `<span class="film-result-ph">${icon('film', 'ic-sm')}</span>`}
            <span class="film-result-text"><strong>${esc(r.title)}</strong><span>${[r.year, r.originalTitle].filter(Boolean).map(esc).join(' · ')}</span></span>
        </button>`).join('');
    box.classList.remove('hidden');
    $('#filmTitle').setAttribute('aria-expanded', 'true');
}

async function searchFilms(q) {
    if (!film.tmdb || q.length < 2) { film.results = []; closeFilmResults(); return; }
    try {
        const data = await api(`/api/films/search?q=${encodeURIComponent(q)}`);
        if ($('#filmTitle').value.trim() !== q) return; // la saisie a changé entre-temps
        film.results = data.results || [];
        film.active = -1;
        renderFilmResults();
    } catch (e) { /* on peut toujours ajouter le titre à la main */ }
}

async function addFilm(body) {
    try {
        await api('/api/films', { method: 'POST', body });
        $('#filmTitle').value = '';
        film.results = [];
        closeFilmResults();
        toast(`« ${body.title} » ajouté à vos films`);
        await ensureFilms(true);
        renderFilms();
    } catch (err) { toast(err.message, 'error'); }
}

function bindFilms() {
    const input = $('#filmTitle');
    input.addEventListener('input', () => {
        clearTimeout(film.searchTimer);
        const q = input.value.trim();
        film.searchTimer = setTimeout(() => searchFilms(q), 300);
    });
    input.addEventListener('keydown', (e) => {
        const n = film.results.length;
        if (!n || $('#filmResults').classList.contains('hidden')) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            film.active = (film.active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
            renderFilmResults();
        } else if (e.key === 'Escape') { e.stopPropagation(); closeFilmResults(); }
    });
    $('#filmResults').addEventListener('mousedown', (e) => e.preventDefault()); // garder le focus dans le champ
    $('#filmResults').addEventListener('click', (e) => {
        const b = e.target.closest('[data-index]');
        if (!b) return;
        const r = film.results[Number(b.dataset.index)];
        addFilm({ title: r.title, year: r.year, tmdbId: r.tmdbId });
    });
    input.addEventListener('blur', () => setTimeout(closeFilmResults, 150));
    $('#filmForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const r = film.active >= 0 ? film.results[film.active] : null;
        if (r) return addFilm({ title: r.title, year: r.year, tmdbId: r.tmdbId });
        const title = input.value.trim();
        if (!title) { input.focus(); return; }
        addFilm({ title });
    });

    // Étoiles de la fenêtre de note
    $('#frStars').addEventListener('click', (e) => {
        const b = e.target.closest('[data-star]');
        if (b) setFilmStars(Number(b.dataset.star));
    });
    $('#frStars').addEventListener('keydown', (e) => {
        const v = Number($('#frStars').dataset.value) || 0;
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); setFilmStars(Math.min(5, v + 1), true); }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); setFilmStars(Math.max(1, v - 1), true); }
    });
    $('#filmRateForm').addEventListener('submit', (e) => { e.preventDefault(); saveFilmRating(true); });
    $('#frLater').addEventListener('click', () => saveFilmRating(false));
}

/* ---------- Coché « vu » : note et commentaire ---------- */
function setFilmStars(n, focus) {
    const box = $('#frStars');
    box.dataset.value = n;
    $$('[data-star]', box).forEach(b => {
        const on = Number(b.dataset.star) <= n;
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', Number(b.dataset.star) === n ? 'true' : 'false');
        b.tabIndex = Number(b.dataset.star) === (n || 1) ? 0 : -1;
        b.innerHTML = icon(on ? 'star-fill' : 'wish');
    });
    if (focus) box.querySelector(`[data-star="${n}"]`)?.focus();
    $('#frError').textContent = '';
}

/** mode « watch » : on vient de le voir (date + note) ; mode « rate » : noter / modifier sa note */
function openFilmRate(id, mode) {
    const f = state.films.find(x => x.id === id);
    if (!f) return;
    const mine = f.ratings?.find(r => r.userId === state.user.id);
    $('#frId').value = id;
    $('#frMode').value = mode;
    $('#filmRateTitle').textContent = mode === 'watch' ? 'Vous l\'avez vu !' : mine ? 'Modifier ma note' : 'Votre note';
    $('#frFilm').innerHTML = `${filmPoster(f, 'xs')}<div><strong>${esc(f.title)}</strong>${f.year ? `<span>${f.year}</span>` : ''}</div>`;
    $('#frStars').innerHTML = [1, 2, 3, 4, 5].map(i => `<button type="button" class="star-btn" data-star="${i}" role="radio" aria-checked="false" aria-label="${i} étoile${i > 1 ? 's' : ''}" tabindex="-1">${icon('wish')}</button>`).join('');
    setFilmStars(mine?.rating || 0);
    $('#frComment').value = mine?.comment || '';
    $('#frDateField').classList.toggle('hidden', mode !== 'watch');
    $('#frDate').value = isoDate(today());
    $('#frLater').classList.toggle('hidden', mode !== 'watch');
    $('#frError').textContent = '';
    openModal('filmRateModal');
    setTimeout(() => $('#frStars [tabindex="0"]')?.focus(), 80);
}

async function saveFilmRating(withRating) {
    const id = Number($('#frId').value);
    const mode = $('#frMode').value;
    const rating = Number($('#frStars').dataset.value) || 0;
    if (withRating && !rating) { $('#frError').textContent = 'Choisissez une note de 1 à 5 étoiles.'; return; }
    try {
        if (mode === 'watch') await api(`/api/films/${id}/watched`, { method: 'POST', body: { watched: true, date: $('#frDate').value || isoDate(today()) } });
        if (withRating) await api(`/api/films/${id}/rating`, { method: 'PUT', body: { rating, comment: $('#frComment').value.trim() || null } });
        closeModal('filmRateModal');
        toast(mode === 'watch' ? 'Film coché comme vu' : 'Note enregistrée');
        await ensureFilms(true);
        renderFilms();
    } catch (err) { $('#frError').textContent = err.message; }
}

/* ---------- Fiche d'un film ---------- */
const fmtRuntime = (min) => (min ? (min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}` : `${min} min`) : null);

async function openFilmSheet(id) {
    const f = (state.films || []).find(x => x.id === id);
    if (!f) return;
    $('#filmSheet').dataset.id = id;
    $('#fsTitle').textContent = f.title;
    renderFilmSheet(f, null);
    openModal('filmSheet');
    try {
        const d = await api(`/api/films/${id}/details`);
        if (Number($('#filmSheet').dataset.id) === id) renderFilmSheet(f, d);
    } catch (e) { if (Number($('#filmSheet').dataset.id) === id) renderFilmSheet(f, {}); }
}

function renderFilmSheet(f, d) {
    const me = state.user.id;
    const det = d?.details || {};
    const overview = d?.overview || f.overview;
    const meta = [f.year, fmtRuntime(det.runtime), d?.genres || f.genres].filter(Boolean).join(' · ');
    const line = (label, value) => (value ? `<p class="fs-line"><span class="fs-label">${label}</span>${esc(value)}</p>` : '');
    const added = f.created_at ? fmtDate(dateOnly(f.created_at), { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    const status = f.watched
        ? `${icon('check', 'ic-sm')}Vu${f.watched_at ? ` le ${fmtDate(dateOnly(f.watched_at), { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}`
        : `${icon('clock', 'ic-sm')}À voir`;
    const ratings = (f.ratings || []).map(r => `
        <div class="fs-rating">
            <div class="fs-rating-head"><span class="who">${esc(r.userId === me ? 'Vous' : r.name)}</span>${filmStars(r.rating)}</div>
            ${r.comment ? `<p>${esc(r.comment)}</p>` : '<p class="muted">Pas de commentaire.</p>'}
        </div>`).join('');
    $('#fsBody').innerHTML = `
        <div class="fs-head">
            ${filmPoster(f, 'fs-poster')}
            <div class="fs-info">
                ${det.originalTitle ? `<p class="fs-orig">${esc(det.originalTitle)}</p>` : ''}
                ${meta ? `<p class="fs-meta">${esc(String(meta))}</p>` : ''}
                ${line('Réalisation', (det.directors || []).join(', '))}
                ${line('Avec', (det.cast || []).join(', '))}
                ${det.voteAverage ? `<p class="fs-line"><span class="fs-label">Public</span>${det.voteAverage.toLocaleString('fr-FR')}/10 sur TMDB</p>` : ''}
                <p class="fs-status ${f.watched ? 'seen' : ''}">${status}</p>
                ${f.author_name ? `<p class="fs-added">Proposé par ${esc(f.author_name)}${added ? ` le ${added}` : ''}</p>` : ''}
            </div>
        </div>
        ${det.tagline ? `<p class="fs-tagline">${esc(det.tagline)}</p>` : ''}
        <h3 class="fs-h">Synopsis</h3>
        <p class="fs-overview">${overview ? esc(overview) : d ? '<span class="muted">Pas de résumé disponible pour ce film.</span>' : '<span class="muted">Chargement…</span>'}</p>
        ${f.watched ? `<h3 class="fs-h">Vos avis</h3>${ratings || '<p class="muted">Pas encore noté.</p>'}` : ''}`;
    const mine = (f.ratings || []).some(r => r.userId === me);
    $('#fsActions').innerHTML = `
        <button type="button" class="icon-btn danger-text fs-delete" data-action="film-delete" data-id="${f.id}" aria-label="Mettre à la corbeille" title="Mettre à la corbeille">${icon('trash', 'ic-sm')}</button>
        ${f.watched ? `<button type="button" class="btn btn-secondary btn-sm" data-action="film-unwatch" data-id="${f.id}">${icon('left', 'ic-sm')}À voir</button>` : ''}
        ${!f.watched ? `<button type="button" class="btn btn-primary btn-sm" data-action="film-watched" data-id="${f.id}">${icon('check', 'ic-sm')}Vu ! Le noter</button>`
            : `<button type="button" class="btn btn-primary btn-sm" data-action="film-rate" data-id="${f.id}">${icon(mine ? 'edit' : 'wish', 'ic-sm')}${mine ? 'Modifier ma note' : 'Donner ma note'}</button>`}`;
}

document.addEventListener('click', async (e) => {
    // Toucher une carte (hors boutons et menu) ouvre sa fiche
    if (!e.target.closest('[data-action], .menu-wrap, button, a')) {
        const card = e.target.closest('#filmList .film-card[data-film]');
        if (card) { openFilmSheet(Number(card.dataset.film)); return; }
    }
    const b = e.target.closest('[data-action^="film-"]');
    if (!b) return;
    const id = Number(b.dataset.id);
    const act = b.dataset.action;
    if (b.closest('#filmSheet') && act !== 'film-open') closeModal('filmSheet');
    if (act === 'film-open') openFilmSheet(id);
    else if (act === 'film-watched') openFilmRate(id, 'watch');
    else if (act === 'film-rate') openFilmRate(id, 'rate');
    else if (act === 'film-unwatch') {
        try { await api(`/api/films/${id}/watched`, { method: 'POST', body: { watched: false } }); await ensureFilms(true); renderFilms(); } catch (err) { toast(err.message, 'error'); }
    } else if (act === 'film-delete') {
        const f = state.films.find(x => x.id === id);
        if (!(await confirmDialog({ title: 'Retirer ce film ?', text: `« ${f?.title || ''} » ira dans la corbeille (restaurable 30 jours).` }))) return;
        try { await api(`/api/films/${id}`, { method: 'DELETE' }); toast('Film mis à la corbeille'); await ensureFilms(true); renderFilms(); } catch (err) { toast(err.message, 'error'); }
    }
});

document.addEventListener('DOMContentLoaded', () => { if (!window.COSY_GATE) bindFilms(); });
