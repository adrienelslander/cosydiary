/* ============================================================
   Rétrospective de l'année, façon « stories »
   Touchez à droite pour avancer, à gauche pour revenir,
   maintenez pour mettre en pause. Ouverte depuis « Nous deux »
   (toutes les années) et depuis l'accueil en fin/début d'année.
   ============================================================ */

const RECAP_MS = 6500;
const MONTHS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const recap = { el: null, slides: [], index: 0, timer: null, started: 0, remaining: RECAP_MS, paused: false };

const rcPlural = (n, one, many) => `${n.toLocaleString('fr-FR')} ${n > 1 ? many : one}`;

function recapSlides(d) {
    const me = state.user?.username || 'Vous';
    const partner = partnerName();
    const s = [];
    s.push({
        theme: 'terra',
        html: `<div class="rc-eyebrow">Rétrospective</div>
            <h2 class="rc-title">Notre année<br><span class="rc-year">${d.year}</span></h2>
            <p class="rc-sub">${esc(me)} &amp; ${esc(partner)}</p>
            <div class="rc-floating" aria-hidden="true">${Array.from({ length: 9 }, (_, i) => `<span style="--i:${i}">${icon('heart-fill')}</span>`).join('')}</div>`
    });
    if (d.activities) {
        const max = Math.max(...d.months, 1);
        s.push({
            theme: 'honey',
            html: `<div class="rc-eyebrow">Le journal</div>
                <div class="rc-big" data-count="${d.activities}">0</div>
                <p class="rc-label">${d.activities > 1 ? 'souvenirs écrits ensemble' : 'souvenir écrit ensemble'}</p>
                <div class="rc-bars" aria-hidden="true">${d.months.map((n, i) => `<span class="${i === d.bestMonth ? 'best' : ''}" style="--h:${Math.round((n / max) * 100)}%;--i:${i}"><i></i><b>${MONTHS_FR[i][0].toUpperCase()}</b></span>`).join('')}</div>
                <p class="rc-sub">Votre mois le plus rempli : <strong>${MONTHS_FR[d.bestMonth]}</strong></p>`
        });
    }
    if (d.photos) {
        s.push({
            theme: 'sage',
            html: `<div class="rc-eyebrow">L'album</div>
                <div class="rc-big" data-count="${d.photos}">0</div>
                <p class="rc-label">${d.photos > 1 ? 'photos de vous deux' : 'photo de vous deux'}</p>
                <div class="rc-collage n${Math.min(d.photoPick.length, 9)}">${d.photoPick.map((p, i) => `<img src="${thumbUrl(p)}" alt="${esc(p.caption || '')}" style="--i:${i}">`).join('')}</div>
                ${d.favorites ? `<p class="rc-sub">dont ${rcPlural(d.favorites, 'favorite', 'favorites')}</p>` : ''}`
        });
    }
    if (d.placesCount) {
        s.push({
            theme: 'sky',
            html: `<div class="rc-eyebrow">Vos lieux</div>
                <div class="rc-big" data-count="${d.placesCount}">0</div>
                <p class="rc-label">${d.placesCount > 1 ? 'lieux partagés' : 'lieu partagé'}</p>
                <ol class="rc-list">${d.places.map((p, i) => `<li style="--i:${i}">${icon('pin', 'ic-sm')}<span>${esc(p.name)}</span><em>${p.n > 1 ? `×${p.n}` : ''}</em></li>`).join('')}</ol>`
        });
    }
    if (d.favorite) {
        const f = d.favorite;
        s.push({
            theme: 'plum',
            html: `<div class="rc-eyebrow">Votre coup de cœur</div>
                <div class="rc-card">
                    ${f.mood ? `<div class="rc-hearts">${icon('heart-fill').repeat(f.mood)}</div>` : ''}
                    <h3>${esc(f.activite)}</h3>
                    <p class="rc-meta">${fmtDate(parseDate(String(f.date).slice(0, 10)), { day: 'numeric', month: 'long' })}${f.lieu ? ` · ${esc(f.lieu)}` : ''}</p>
                    ${f.ressenti ? `<blockquote>${esc(f.ressenti.length > 220 ? `${f.ressenti.slice(0, 220)}…` : f.ressenti)}</blockquote>` : ''}
                </div>`
        });
    }
    if (d.messages) {
        s.push({
            theme: 'rose',
            html: `<div class="rc-eyebrow">Les messages</div>
                <div class="rc-big" data-count="${d.messages}">0</div>
                <p class="rc-label">${d.messages > 1 ? 'messages échangés' : 'message échangé'}</p>
                <div class="rc-chips">
                    ${d.hearts ? `<span style="--i:0">${icon('heart-fill', 'ic-sm')}${rcPlural(d.hearts, 'cœur envoyé', 'cœurs envoyés')}</span>` : ''}
                    ${d.maxCombo > 1 ? `<span style="--i:1">Record : combo ×${d.maxCombo}</span>` : ''}
                    ${d.chattiest ? `<span style="--i:2">Le plus de messages : ${esc(d.chattiest)}</span>` : ''}
                </div>`
        });
    }
    if (d.wishesDone.length) {
        const unique = [...new Set(d.wishesDone)];
        s.push({
            theme: 'honey',
            html: `<div class="rc-eyebrow">Nos envies</div>
                <div class="rc-big" data-count="${d.wishesDone.length}">0</div>
                <p class="rc-label">${d.wishesDone.length > 1 ? 'envies réalisées' : 'envie réalisée'}</p>
                <ol class="rc-list">${unique.slice(0, 5).map((w, i) => `<li style="--i:${i}">${icon('check', 'ic-sm')}<span>${esc(w)}</span></li>`).join('')}</ol>`
        });
    }
    if (d.films) {
        s.push({
            theme: 'plum',
            html: `<div class="rc-eyebrow">Nos films</div>
                <div class="rc-big" data-count="${d.films}">0</div>
                <p class="rc-label">${d.films > 1 ? 'films vus ensemble' : 'film vu ensemble'}</p>
                ${d.bestFilm ? `<div class="rc-card rc-film">${d.bestFilm.poster ? `<img src="/uploads/${esc(d.bestFilm.poster)}" alt="">` : ''}<div><p class="rc-meta">Votre préféré</p><h3>${esc(d.bestFilm.title)}</h3><p class="rc-meta">${String(d.bestFilm.avg).replace('.', ',')} / 5</p></div></div>` : ''}`
        });
    }
    if (d.questions) {
        s.push({
            theme: 'sky',
            html: `<div class="rc-eyebrow">Questions du jour</div>
                <div class="rc-big" data-count="${d.questions}">0</div>
                <p class="rc-label">${d.questions > 1 ? 'questions partagées' : 'question partagée'}</p>
                <p class="rc-sub">Autant de petites confidences.</p>`
        });
    }
    s.push({
        theme: 'terra',
        final: true,
        html: `${d.daysTogether ? `<div class="rc-eyebrow">${d.year === new Date().getFullYear() ? 'Aujourd\'hui' : `Au 31 décembre ${d.year}`}</div>
                <div class="rc-big" data-count="${d.daysTogether}">0</div>
                <p class="rc-label">jours ensemble</p>` : `<h2 class="rc-title">Merci pour<br>cette année</h2>`}
            <p class="rc-sub">Et ce n'est que le début.</p>
            <div class="rc-actions">
                <a class="btn btn-light" href="/book.html?year=${d.year}">${icon('book', 'ic-sm')}Livre de l'année</a>
                <button class="btn btn-outline-light" type="button" data-rc="replay">Revoir</button>
            </div>`
    });
    return s;
}

async function openRecap(year) {
    const y = Number(year) || new Date().getFullYear();
    let d;
    try { d = await api(`/api/stats/year/${y}`); } catch (e) { toast(e.message, 'error'); return; }
    closeRecap(true);
    recap.slides = recapSlides(d);
    recap.index = 0;
    const el = document.createElement('div');
    el.className = 'recap';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', `Rétrospective ${y}`);
    el.innerHTML = `<div class="rc-progress">${recap.slides.map(() => '<span><i></i></span>').join('')}</div>
        <button class="icon-btn rc-close" type="button" data-rc="close" aria-label="Fermer la rétrospective">${icon('x')}</button>
        <div class="rc-stage" aria-live="polite"></div>
        <button class="rc-zone rc-prev" type="button" data-rc="prev" aria-label="Précédent"></button>
        <button class="rc-zone rc-next" type="button" data-rc="next" aria-label="Suivant"></button>`;
    document.body.appendChild(el);
    document.body.style.overflow = 'hidden';
    recap.el = el;
    recap.lastFocus = document.activeElement;

    el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-rc]');
        if (!b || recap.holdUsed) { recap.holdUsed = false; return; }
        const a = b.dataset.rc;
        if (a === 'close') closeRecap();
        else if (a === 'next') recapGo(recap.index + 1);
        else if (a === 'prev') recapGo(recap.index - 1);
        else if (a === 'replay') recapGo(0);
    });
    // Maintenir pour mettre en pause
    let holdTimer;
    el.addEventListener('pointerdown', (e) => {
        if (!e.target.closest('.rc-zone')) return;
        holdTimer = setTimeout(() => { recap.holdUsed = true; recapPause(true); }, 250);
    });
    const release = () => { clearTimeout(holdTimer); if (recap.paused) recapPause(false); };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    recap.onKey = (e) => {
        if (e.key === 'Escape') closeRecap();
        else if (e.key === 'ArrowRight' || e.key === ' ') recapGo(recap.index + 1);
        else if (e.key === 'ArrowLeft') recapGo(recap.index - 1);
        else return;
        e.preventDefault();
        e.stopPropagation();
    };
    window.addEventListener('keydown', recap.onKey, true);
    recapGo(0);
    el.querySelector('.rc-close').focus({ preventScroll: true });
}

function recapGo(i) {
    if (!recap.el) return;
    // Après la dernière page : la rétrospective se ferme
    if (i >= recap.slides.length) { closeRecap(); return; }
    recap.index = Math.max(0, i);
    const slide = recap.slides[recap.index];
    recap.el.dataset.theme = slide.theme;
    const stage = recap.el.querySelector('.rc-stage');
    stage.innerHTML = `<div class="rc-slide">${slide.html}</div>`;
    stage.querySelectorAll('[data-count]').forEach(countUp);
    recap.el.querySelectorAll('.rc-progress span').forEach((bar, k) => {
        bar.className = k < recap.index ? 'done' : k === recap.index ? 'now' : '';
    });
    clearTimeout(recap.timer);
    recap.remaining = RECAP_MS;
    recap.paused = false;
    recap.el.classList.remove('paused');
    const now = recap.el.querySelector('.rc-progress .now i');
    if (now) now.style.animationDuration = `${RECAP_MS}ms`;
    if (!slide.final) startRecapTimer();
}

function startRecapTimer() {
    recap.started = Date.now();
    recap.timer = setTimeout(() => recapGo(recap.index + 1), recap.remaining);
}

function recapPause(on) {
    if (!recap.el || recap.slides[recap.index]?.final) return;
    recap.paused = on;
    recap.el.classList.toggle('paused', on);
    if (on) { clearTimeout(recap.timer); recap.remaining -= Date.now() - recap.started; } else startRecapTimer();
}

function closeRecap(silent) {
    if (!recap.el) return;
    clearTimeout(recap.timer);
    window.removeEventListener('keydown', recap.onKey, true);
    recap.el.remove();
    recap.el = null;
    if (!$('.modal-backdrop.open')) document.body.style.overflow = '';
    if (!silent && recap.lastFocus && document.contains(recap.lastFocus)) recap.lastFocus.focus({ preventScroll: true });
}

/** Chiffre qui défile jusqu'à sa valeur */
function countUp(el) {
    const target = Number(el.dataset.count) || 0;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = target.toLocaleString('fr-FR'); return; }
    const start = performance.now();
    const dur = Math.min(1600, 500 + target * 8);
    const step = (t) => {
        const p = Math.min(1, (t - start) / dur);
        el.textContent = Math.round(target * (1 - Math.pow(1 - p, 3))).toLocaleString('fr-FR');
        if (p < 1 && el.isConnected) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
}

/* ---------- Points d'entrée ---------- */

/** « Nous deux » : carte « Notre année » avec le choix de l'année */
async function renderYearCard() {
    const sel = $('#recapYear');
    if (!sel || sel.dataset.loaded) return;
    try {
        const years = await api('/api/stats/years');
        const list = years.length ? years : [new Date().getFullYear()];
        sel.innerHTML = list.map(y => `<option value="${y}">${y}</option>`).join('');
        sel.dataset.loaded = '1';
    } catch (e) { /* ignore */ }
}

/** Accueil : en décembre et en janvier, proposer la rétrospective de l'année (une fois fermée, elle ne revient pas) */
function recapPromoYear() {
    const d = new Date();
    if (d.getMonth() === 11 && d.getDate() >= 10) return d.getFullYear();
    if (d.getMonth() === 0) return d.getFullYear() - 1;
    return null;
}
function renderRecapPromo() {
    const card = $('#recapPromo');
    const y = recapPromoYear();
    let dismissed = false;
    try { dismissed = localStorage.getItem(`cosy-recap-${y}`) === 'closed'; } catch (e) { /* ignore */ }
    card.classList.toggle('hidden', !y || dismissed || !hasPartner());
    if (y) { $('#recapPromoYear').textContent = y; $('#recapPromoBtn').dataset.year = y; }
}

document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-action="open-recap"], [data-action="close-recap-promo"], [data-action="open-book"]');
    if (!b) return;
    const act = b.dataset.action;
    if (act === 'open-recap') openRecap(b.dataset.year || $('#recapYear')?.value || recapPromoYear());
    else if (act === 'open-book') location.href = `/book.html?year=${$('#recapYear')?.value || new Date().getFullYear()}`;
    else {
        try { localStorage.setItem(`cosy-recap-${recapPromoYear()}`, 'closed'); } catch (err) { /* ignore */ }
        $('#recapPromo').classList.add('hidden');
    }
});
