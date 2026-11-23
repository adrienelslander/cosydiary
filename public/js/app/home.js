/* Cosy Diary — page d'accueil */
'use strict';

// ==========================================================
// Accueil
// ==========================================================
async function loadHome() {
    renderHomeHero();
    renderRecapPromo();
    loadQotd();
    try {
        const [stats] = await Promise.all([
            api(`/api/stats?today=${isoDate(today())}`),
            ensureActivities(),
            ensureDates(),
            ensureWishes()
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
        $('#heroTitle').innerHTML = `${esc(u.username)} <em>&amp;</em> ${esc(partnerName())}`;
    } else {
        $('#heroTitle').textContent = 'Votre journal à deux';
    }

    const start = parseDate(u.coupleStartDate);
    if (start) {
        const days = daysBetween(start, today());
        $('#daysTogether').textContent = days.toLocaleString('fr-FR');
        $('#daysTogetherLbl').textContent = days > 1 ? 'jours ensemble' : 'jour ensemble';
        const { y, m } = duration(start);
        $('#heroText').textContent = y > 0
            ? `Ensemble depuis ${plural(y, 'an')}${m ? ` et ${m} mois` : ''}. Chaque petit moment compte.`
            : `Ensemble depuis le ${fmtDate(u.coupleStartDate)}. Chaque petit moment compte.`;
        $('#heroCounter').classList.remove('hidden');
    } else {
        $('#heroCounter').classList.add('hidden');
        $('#heroText').innerHTML = hasPartner()
            ? 'Indiquez <a href="#profile" data-nav="profile" style="color:#fff;text-decoration:underline">la date de début de votre histoire</a> pour voir vos jours ensemble.'
            : 'Commencez par <a href="#nous" data-nav="nous" style="color:#fff;text-decoration:underline">relier vos deux comptes</a>';
    }
}

function renderHome() {
    const s = state.stats;
    const year = new Date().getFullYear();
    $('#statActivities').textContent = s.activities.toLocaleString('fr-FR');
    $('#statPhotos').textContent = s.photos.toLocaleString('fr-FR');
    $('#statMessages').textContent = s.messages.toLocaleString('fr-FR');
    $('#statYear').textContent = s.activitiesThisYear;
    $('#statYearLbl').textContent = `souvenirs en ${year}`;

    // Objectif
    const goal = state.user?.yearlyGoal || 150;
    const pct = Math.min(100, Math.round((s.activitiesThisYear / goal) * 100));
    $('#goalYear').textContent = year;
    $('#goalFill').style.width = `${pct}%`;
    $('#goalPct').textContent = `${pct}%`;
    const left = goal - s.activitiesThisYear;
    $('#goalText').textContent = left > 0 ? `${s.activitiesThisYear} / ${goal} · encore ${left}` : `${s.activitiesThisYear} / ${goal} · objectif atteint !`;

    // Derniers souvenirs
    const recent = (state.activities || []).slice(0, 3);
    $('#recentActivities').innerHTML = recent.length
        ? `<div class="activity-list" style="grid-template-columns:1fr">${recent.map(a => activityCard(a, { menu: false })).join('')}</div>`
        : emptyBlock('book', 'Aucun souvenir pour l\'instant', 'Racontez votre premier moment à deux.', '<button class="btn btn-primary btn-sm" data-action="new-activity">Ajouter un souvenir</button>', true);

    // Dernières photos
    $('#recentPhotos').innerHTML = s.latestPhotos.length
        ? `<div class="photo-strip">${s.latestPhotos.slice(0, 8).map(p => `
            <button data-action="open-photo" data-id="${p.id}" data-scope="latest" aria-label="${esc(p.caption || 'Photo')}">
                <img src="${thumbUrl(p)}" alt="" loading="lazy">
            </button>`).join('')}</div>`
        : emptyBlock('image', 'Pas encore de photo', 'Ajoutez vos plus beaux clichés.', '<button class="btn btn-primary btn-sm" data-action="upload-photos">Ajouter des photos</button>', true);

    // Ce jour-là
    const mem = s.memories || [];
    $('#memoriesCard').classList.toggle('hidden', mem.length === 0);
    $('#memories').innerHTML = mem.map(m => m.kind === 'photo'
        ? `<button class="memory" data-action="open-photo" data-id="${m.id}" data-scope="memories" style="text-align:left">
               <img src="/uploads/${esc(m.filename)}" alt="" loading="lazy">
               <div><div class="ago">${timeAgoYears(m.date)}</div><div class="t">${esc(m.title || 'Une photo de vous')}</div></div>
           </button>`
        : `<a class="memory" href="#journal" data-nav="journal">
               <span class="m-ic">${icon('book')}</span>
               <div><div class="ago">${timeAgoYears(m.date)}</div><div class="t">${esc(m.title)}</div>${m.lieu ? `<div class="muted" style="font-size:.8rem">${esc(m.lieu)}</div>` : ''}</div>
           </a>`).join('');

    // Envies
    const open = (state.wishes || []).filter(w => !w.done);
    $('#homeWishes').innerHTML = open.length
        ? open.slice(0, 4).map(w => `<a class="home-wish" href="#envies" data-nav="envies"><span class="home-wish-ic">${icon(CAT[w.category]?.icon || 'sparkle', 'ic-sm')}</span><span class="home-wish-title" title="${esc(w.title)}">${esc(w.title)}</span></a>`).join('')
            + (open.length > 4 ? `<a href="#envies" data-nav="envies" class="link-btn" style="margin-top:.6rem">+ ${open.length - 4} autre${open.length - 4 > 1 ? 's' : ''}</a>` : '')
        : emptyBlock('sparkle', 'Aucune envie', 'Notez ce que vous rêvez de faire ensemble.', '<a href="#envies" data-nav="envies" class="btn btn-secondary btn-sm">Ajouter une envie</a>', true);
    renderInstallCard();

    // À venir
    const events = upcomingEvents().slice(0, 4);
    $('#upcomingEvents').innerHTML = events.length
        ? events.map(e => eventRow(e)).join('')
        : emptyBlock('calendar', 'Rien de prévu', 'Ajoutez vos anniversaires et dates importantes.', '<a href="#nous" data-nav="nous" class="btn btn-secondary btn-sm">Ajouter une date</a>', true);
}

function emptyBlock(art, title, text, action = '', small = false) {
    // Titre de niveau 2 sous le titre de page, de niveau 3 dans une carte déjà titrée
    const h = small ? 'h3' : 'h2';
    return `<div class="empty ${small ? 'small' : ''}"><div class="empty-art">${icon(art)}</div><${h} class="empty-title">${title}</${h}><p>${text}</p>${action}</div>`;
}
