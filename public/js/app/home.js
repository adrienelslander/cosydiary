/* Cosy Diary — page d'accueil */
'use strict';

// ==========================================================
// Accueil
// ==========================================================
async function loadHome() {
    renderHomeHero();
    renderRecapPromo();
    try {
        const [stats] = await Promise.all([
            api(`/api/stats?today=${isoDate(today())}`),
            ensureActivities(),
            ensureDates(),
            ensureWishes(),
            hasPartner() ? ensureFilms().catch(() => null) : null,
            hasPartner() ? api('/api/questions/today').then(q => { state.qotd = q; }).catch(() => {}) : null
        ]);
        state.stats = stats;
        renderHome();
    } catch (e) {
        toast(e.message, 'error');
    }
}

function renderHomeHero() {
    const u = state.user || {};
    const h = new Date().getHours();
    const hello = h < 5 ? 'Bonne nuit' : h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir';
    $('#heroGreet').innerHTML = `${icon(h >= 18 || h < 5 ? 'moon' : 'sun', 'ic-sm')}<span>${esc(`${hello} ${u.username || ''}`)}</span>`;

    if (hasPartner()) {
        $('#heroTitle').innerHTML = `${esc(u.username)} <em>&amp;</em> ${esc(partnerName())},`;
    } else {
        $('#heroTitle').textContent = 'Votre journal à deux';
    }

    $('#homeEnvelope')?.classList.toggle('hidden', !hasPartner());

    const start = parseDate(u.coupleStartDate);
    if (start) {
        const days = daysBetween(start, today());
        $('#daysTogether').textContent = days.toLocaleString('fr-FR');
        $('#daysTogetherLbl').textContent = days > 1 ? 'jours' : 'jour';
        const { y, m } = duration(start);
        $('#heroText').textContent = y > 0
            ? `Ensemble depuis ${plural(y, 'an')}${m ? ` et ${m} mois` : ''}. Chaque petit moment compte.`
            : `Ensemble depuis le ${fmtDate(u.coupleStartDate)}. Chaque petit moment compte.`;
        $('#heroCounter').classList.remove('hidden');
    } else {
        $('#heroCounter').classList.add('hidden');
        $('#heroText').innerHTML = hasPartner()
            ? 'Indiquez <a href="#profile" data-nav="profile">la date de début de votre histoire</a> pour voir vos jours ensemble.'
            : 'Commencez par <a href="#nous" data-nav="nous">relier vos deux comptes</a>';
    }
}

function renderHome() {
    const s = state.stats;
    if (!s) return;
    const acts = state.activities || [];

    // Objectif de l'année : une simple ligne sous le compteur
    const goal = state.user?.yearlyGoal || 150;
    const goalLine = $('#heroGoal') || Object.assign(document.createElement('p'), { id: 'heroGoal', className: 'hero-goal' });
    if (!goalLine.isConnected) $('#heroText').after(goalLine);
    goalLine.textContent = `${plural(s.activitiesThisYear, 'souvenir')} en ${new Date().getFullYear()}${s.activitiesThisYear >= goal ? ' : objectif atteint !' : `, objectif ${goal}`}`;

    renderHomeActions(s);

    // Question du jour : l'enveloppe ne s'affiche que s'il y a quelque chose à faire
    const q = state.qotd;
    const env = $('#homeEnvelope');
    const showEnv = !!(hasPartner() && q && !q.mine);
    env.classList.toggle('hidden', !showEnv);
    if (showEnv) {
        env.querySelector('.envelope-text').innerHTML = `<span class="envelope-kicker">Question du jour</span>${q.partnerAnswered ? `${esc(partnerName())} a répondu, à vous !` : 'Une question vous attend'}`;
    }

    // Ce jour-là
    const mem = (s.memories || [])[0];
    showHomeBlock('#homeMemory', mem, () => {
        const more = s.memories.length - 1;
        const media = mem.kind === 'photo'
            ? `<span class="home-memory-photo photo-corners"><img src="/uploads/${esc(mem.filename)}" alt="" loading="lazy"></span>`
            : `<span class="home-memory-photo is-empty">${icon('book')}</span>`;
        const attrs = mem.kind === 'photo' ? `data-action="open-photo" data-id="${mem.id}" data-scope="memories"` : 'data-nav="journal"';
        return `<h2 class="home-kicker" id="homeMemoryTitle">${esc(timeAgoYears(mem.date))}, jour pour jour</h2>
            <button type="button" class="home-memory" ${attrs}>
                ${media}
                <span class="home-memory-text"><span class="hand">${esc(mem.title || 'Une photo de vous deux')}</span>${mem.lieu ? `<span class="muted">${esc(mem.lieu)}</span>` : ''}${more > 0 ? `<span class="muted">et ${plural(more, 'autre souvenir', 'autres souvenirs')} ce jour-là</span>` : ''}</span>
            </button>`;
    });

    // Bientôt : seulement ce qui approche vraiment
    const soon = upcomingEvents().filter(e => daysBetween(today(), e.next) <= 45).slice(0, 2);
    showHomeBlock('#homeSoon', soon.length, () => `<h2 class="home-kicker" id="homeSoonTitle">Bientôt</h2>
        <div class="event-list">${soon.map(e => eventRow(e)).join('')}</div>`);

    // Le dernier souvenir (un seul, en grand)
    const last = acts.find(a => !a.queued);
    showHomeBlock('#homeLast', last, () => `<div class="home-block-head"><h2 class="home-kicker" id="homeLastTitle">Votre dernier souvenir</h2><a href="#journal" data-nav="journal" class="link-btn">Tout le journal ${icon('right', 'ic-sm')}</a></div>
        ${activityCard(last, { menu: false })}
        ${daysBetween(parseDate(last.date), today()) >= 7 ? `<p class="home-nudge hand">${daysBetween(parseDate(last.date), today())} jours déjà… un nouveau moment à raconter ?</p>` : ''}`);

    // Une envie à réaliser : une suggestion qui change chaque jour
    const open = (state.wishes || []).filter(w => !w.done && !w.queued);
    const dayIndex = Math.floor(Date.now() / 86400000);
    const wish = open.length ? open[dayIndex % open.length] : null;
    showHomeBlock('#homeWish', wish, () => `<h2 class="home-kicker" id="homeWishTitle">Et si cette semaine…</h2>
        <div class="home-wish-card">
            <span class="home-wish-ic">${icon(CAT[wish.category]?.icon || 'wish')}</span>
            <span class="home-wish-text"><strong>${esc(wish.title)}</strong><span class="muted">${open.length > 1 ? `une de vos ${open.length} envies` : 'votre envie du moment'}</span></span>
            <a href="#envies" data-nav="envies" class="btn btn-secondary btn-sm">Nos envies</a>
        </div>`);

    // Le film de ce soir
    const films = state.films || [];
    const tonight = films.find(f => !f.watched);
    showHomeBlock('#homeFilm', tonight, () => `<h2 class="home-kicker" id="homeFilmTitle">Ce soir, on regarde ?</h2>
        <div class="home-film">
            ${filmPoster(tonight, 'sm')}
            <span class="home-film-text"><strong>${esc(tonight.title)}</strong><span class="muted">${[tonight.year, tonight.genres].filter(Boolean).map(esc).join(' · ')}</span></span>
            <span class="home-film-actions">
                <button type="button" class="btn btn-secondary btn-sm" data-action="film-watched" data-id="${tonight.id}">${icon('check', 'ic-sm')}Vu</button>
                <a href="#films" data-nav="films" class="link-btn">Nos films</a>
            </span>
        </div>`);

    // Les dernières photos
    showHomeBlock('#homePhotos', s.latestPhotos.length, () => `<div class="home-block-head"><h2 class="home-kicker" id="homePhotosTitle">Dernières photos</h2><a href="#album" data-nav="album" class="link-btn">L'album ${icon('right', 'ic-sm')}</a></div>
        <div class="photo-strip">${s.latestPhotos.slice(0, 4).map(p => `
            <button data-action="open-photo" data-id="${p.id}" data-scope="latest" aria-label="${esc(p.caption || 'Photo')}">
                <img src="${thumbUrl(p)}" alt="" loading="lazy">
            </button>`).join('')}</div>`);

    // Tout est vide : un seul message d'accueil
    const nothing = !last && !s.latestPhotos.length && !wish && !tonight && !mem && !soon.length;
    $('#homeEmpty').classList.toggle('hidden', !nothing);
    if (nothing) $('#homeEmpty').innerHTML = emptyBlock('book', 'Votre histoire commence ici', 'Racontez votre premier moment à deux, ajoutez vos photos et vos envies : cette page les mettra en avant.');
    renderInstallCard();
}

/** Affiche un bloc de l'accueil s'il a du contenu */
function showHomeBlock(sel, cond, html) {
    const el = $(sel);
    el.classList.toggle('hidden', !cond);
    el.innerHTML = cond ? html() : '';
}

/**
 * Les deux actions les plus utiles maintenant, côte à côte.
 * Chaque situation a un poids ; on garde les deux premières.
 */
function renderHomeActions(s) {
    const acts = state.activities || [];
    const me = state.user?.id;
    const h = new Date().getHours();
    const todayIso = isoDate(today());
    const last = acts.find(a => !a.queued);
    const daysSince = last ? daysBetween(parseDate(last.date), today()) : Infinity;
    const hasToday = acts.some(a => dateOnly(a.date) === todayIso);
    const toRate = (state.films || []).find(f => f.watched && !f.ratings?.some(r => r.userId === me));
    const c = [];
    if (s.unread > 0 && hasPartner()) c.push({ w: 95, nav: 'chat', icon: 'mail', label: s.unread > 1 ? `Lire ${s.unread} messages` : 'Lire le message' });
    if (toRate) c.push({ w: 78, action: 'film-rate', id: toRate.id, icon: 'star-fill', label: `Noter « ${toRate.title} »` });
    if (!last) c.push({ w: 90, action: 'new-activity', icon: 'plus', label: 'Premier souvenir' });
    else if (h >= 18 && !hasToday) c.push({ w: 72, action: 'new-activity', icon: 'edit', label: 'Raconter la journée' });
    else if (daysSince >= 7) c.push({ w: 70, action: 'new-activity', icon: 'edit', label: 'Raconter un moment' });
    if (hasToday) c.push({ w: 64, action: 'upload-photos', icon: 'upload', label: 'Photos du jour' });
    if (s.undatedPhotos > 0) c.push({ w: 52, action: 'home-undated', icon: 'calendar', label: `Dater ${plural(s.undatedPhotos, 'photo')}` });
    c.push({ w: 40, action: 'new-activity', icon: 'plus', label: 'Nouveau souvenir' });
    c.push({ w: 35, action: 'upload-photos', icon: 'upload', label: 'Ajouter des photos' });
    const picked = [];
    c.sort((a, b) => b.w - a.w).forEach(x => {
        if (picked.length < 2 && !picked.some(p => (p.action || p.nav) === (x.action || x.nav))) picked.push(x);
    });
    $('#heroActions').innerHTML = picked.map((x, i) => {
        const cls = `btn ${i === 0 ? 'btn-primary' : 'btn-secondary'}`;
        const inner = `${icon(x.icon, 'ic-sm')}<span>${esc(x.label)}</span>`;
        return x.nav
            ? `<a class="${cls}" href="#${x.nav}" data-nav="${x.nav}">${inner}</a>`
            : `<button type="button" class="${cls}" data-action="${x.action}"${x.id ? ` data-id="${x.id}"` : ''}>${inner}</button>`;
    }).join('');
}

// « Dater les photos » : l'album, filtré sur les photos sans date
document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-action="home-undated"]')) return;
    state.album = { ...(state.album || {}), undated: true };
    navigate('album');
});

function emptyBlock(art, title, text, action = '', small = false) {
    // Titre de niveau 2 sous le titre de page, de niveau 3 dans une carte déjà titrée
    const h = small ? 'h3' : 'h2';
    return `<div class="empty ${small ? 'small' : ''}"><div class="empty-art">${icon(art)}</div><${h} class="empty-title">${title}</${h}><p>${text}</p>${action}</div>`;
}
