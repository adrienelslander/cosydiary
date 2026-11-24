/* ============================================================
   Visite guidée
   Proposée une fois à la première ouverture de cette version de
   l'application (y compris pour ceux qui l'utilisaient déjà),
   puis rejouable depuis le profil (« Revoir la visite guidée »).
   Chaque étape ouvre la bonne page et met en lumière la zone
   concernée ; les étapes s'adaptent au téléphone et à l'ordinateur.
   ============================================================ */

const TOUR_KEY = 'cosy-tour-v1';
const isPhoneLayout = () => window.matchMedia('(max-width: 900px)').matches;

/** Étapes : target(phone?) renvoie un sélecteur, ou null pour une carte centrée */
const TOUR_STEPS = [
    {
        page: 'home', target: (phone) => (phone ? '#heroCounter' : '#page-home .hero'),
        title: 'L\'accueil',
        text: (phone) => (phone
            ? 'Votre tableau de bord : les jours passés ensemble, puis en faisant défiler, les prochaines dates importantes, vos derniers souvenirs, vos photos et « ce jour-là ».'
            : 'Votre tableau de bord : depuis combien de temps vous êtes ensemble, les prochaines dates importantes, vos derniers souvenirs, vos photos et « ce jour-là ».')
    },
    {
        page: 'home', target: (phone) => (phone ? '.tabbar' : '.sidebar .nav'),
        title: 'La navigation',
        text: (phone) => (phone
            ? 'Cette barre vous emmène partout : Accueil, Souvenirs (journal et album), Envies (envies et films), Messages et Nous. Chaque onglet rouvre la dernière sous-page consultée. Votre profil est en haut à droite. Une pastille signale les messages non lus.'
            : 'Ce menu vous emmène partout. Astuce : les touches 1 à 7 du clavier ouvrent directement chaque page.')
    },
    {
        page: 'journal', target: () => '#page-journal .toolbar',
        title: 'Le journal',
        text: 'Vos souvenirs, rangés par mois, avec le lieu, une catégorie et un coup de cœur. Cherchez un mot, filtrez par année ou par catégorie, touchez un souvenir pour le relire.'
    },
    {
        page: 'journal', target: (phone) => (phone ? '#fab' : '#page-journal .page-head .btn-primary'),
        title: 'Ajouter un souvenir',
        text: (phone) => (phone
            ? 'Ce bouton ajoute un souvenir. Il change selon la page : ajouter des photos dans l\'album, une envie dans « Nos envies ».'
            : 'Ce bouton ajoute un souvenir (raccourci : touche N). Dans l\'album, il ajoute des photos.')
    },
    {
        page: 'album', target: () => '#page-album .toolbar',
        title: 'L\'album photo',
        text: 'Vos photos se rangent toutes seules par date : elle est lue dans la photo, ou ajoutée à la main. « À dater » retrouve celles qui n\'en ont pas. Touchez une photo pour l\'agrandir, la mettre en favorite ou la dater.'
    },
    {
        page: 'envies', target: (phone) => (phone ? '.tabbar [data-group="envies"]' : '.sidebar [data-nav="envies"]'),
        title: 'Nos envies',
        text: 'Ce que vous rêvez de faire ensemble ; une envie réalisée peut devenir un souvenir. En haut, « Films » : vos films à regarder, à cocher une fois vus avec une note chacun.'
    },
    {
        page: 'chat', target: () => ($('#chatBox:not(.hidden)') ? '#chatForm' : '#page-chat'),
        title: 'Les messages',
        text: (phone) => (phone
            ? 'Votre messagerie privée, en direct. Le visage à gauche : votre humeur du moment. Touchez deux fois un message pour un cœur (continuez pour un combo), glissez-le vers la droite pour y répondre, maintenez-le pour réagir. Maintenez le micro pour un message vocal. Et chaque jour, une question du jour à deux.'
            : 'Votre messagerie privée, en direct. Le visage à gauche : votre humeur du moment. Double-cliquez sur un message pour un cœur ; au survol, réagissez ou répondez. Maintenez le micro (ou Espace) pour un message vocal. Et chaque jour, une question du jour à deux.')
    },
    {
        page: 'nous', target: (phone) => (phone ? '.tabbar [data-nav="nous"]' : '.sidebar [data-nav="nous"]'),
        title: 'Nous deux',
        text: 'Votre couple : depuis quand vous êtes ensemble, vos dates importantes avec rappels la veille et le jour même, et votre objectif de souvenirs de l\'année.'
    },
    {
        page: 'profile', target: (phone) => (phone ? '.topbar-avatar' : '.me-link'),
        title: 'Profil et réglages',
        text: 'Votre photo et vos informations, les notifications, le thème clair ou sombre, la sauvegarde de vos données, la corbeille… et cette visite, à revoir quand vous voulez.'
    },
    {
        page: 'home', target: () => null,
        title: 'C\'est parti !',
        text: 'Vous savez tout. Ajoutez un premier souvenir, quelques photos, ou écrivez un mot doux à votre moitié.',
        final: true
    }
];

const tour = { el: null, index: 0, onKey: null, onResize: null };

function tourStorageKey() { return `${TOUR_KEY}:${state.user?.id || 'anon'}`; }
function tourSeen() { try { return localStorage.getItem(tourStorageKey()) === '1'; } catch (e) { return true; } }
function markTourSeen() { try { localStorage.setItem(tourStorageKey(), '1'); } catch (e) { /* ignore */ } }

/** À l'ouverture de l'application : proposer la visite une seule fois */
function maybeOfferTour() {
    if (window.COSY_GATE || !state.user || tourSeen()) return;
    if ($('.modal-backdrop.open') || $('#lightbox.open') || /[?&](new|upload)=/.test(location.hash)) return;
    markTourSeen(); // proposée une fois ; ensuite depuis le profil
    const name = state.user.username ? `, ${esc(state.user.username)}` : '';
    openTourShell();
    renderTourCard({
        title: `Bienvenue${name} !`,
        text: 'Cosy Diary fait peau neuve. Une visite guidée d\'une minute pour découvrir chaque page ?',
        actions: `<button class="btn btn-ghost" type="button" data-tour="close">Plus tard</button>
                  <button class="btn btn-primary" type="button" data-tour="start">${icon('sparkle', 'ic-sm')}Commencer la visite</button>`,
        note: 'Vous pourrez la relancer à tout moment depuis votre profil.',
        center: true
    });
}

function startTour() {
    markTourSeen();
    if (!tour.el) openTourShell();
    tour.index = 0;
    showTourStep();
}

function openTourShell() {
    const el = document.createElement('div');
    el.id = 'tour';
    el.className = 'tour';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-labelledby', 'tourTitle');
    el.innerHTML = '<div class="tour-spot"></div><div class="tour-card" tabindex="-1"></div>';
    document.body.appendChild(el);
    tour.el = el;
    tour.lastFocus = document.activeElement;
    document.body.classList.add('tour-open');

    el.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-tour]');
        if (!btn) return;
        const a = btn.dataset.tour;
        if (a === 'start') startTour();
        else if (a === 'next') goTourStep(tour.index + 1);
        else if (a === 'prev') goTourStep(tour.index - 1);
        else if (a === 'close') closeTour();
        else if (a === 'done') { closeTour(); navigate('home'); }
    });
    // Le clavier pilote la visite (et rien d'autre pendant ce temps)
    tour.onKey = (e) => {
        if (!tour.el) return;
        const card = tour.el.querySelector('.tour-card');
        if (e.key === 'Escape') { e.preventDefault(); closeTour(); }
        else if (e.key === 'ArrowRight' && tour.started) { e.preventDefault(); goTourStep(tour.index + 1); }
        else if (e.key === 'ArrowLeft' && tour.started) { e.preventDefault(); goTourStep(tour.index - 1); }
        else if (e.key === 'Tab') {
            const items = $$('button', card);
            if (!items.length) return;
            const i = items.indexOf(document.activeElement);
            e.preventDefault();
            items[(i + (e.shiftKey ? items.length - 1 : 1)) % items.length].focus();
        } else if (!(e.key === 'Enter' || e.key === ' ')) return;
        e.stopPropagation();
    };
    window.addEventListener('keydown', tour.onKey, true);
    tour.onResize = () => { if (tour.started) placeTour(); };
    window.addEventListener('resize', tour.onResize);
}

function closeTour() {
    if (!tour.el) return;
    window.removeEventListener('keydown', tour.onKey, true);
    window.removeEventListener('resize', tour.onResize);
    tour.el.classList.add('leaving');
    const el = tour.el;
    tour.el = null;
    tour.started = false;
    document.body.classList.remove('tour-open');
    setTimeout(() => el.remove(), 250);
    if (tour.lastFocus && document.contains(tour.lastFocus)) tour.lastFocus.focus?.({ preventScroll: true });
}

function goTourStep(i) {
    if (i < 0 || i >= TOUR_STEPS.length) return;
    tour.index = i;
    showTourStep();
}

function showTourStep() {
    tour.started = true;
    const step = TOUR_STEPS[tour.index];
    const phone = isPhoneLayout();
    if (state.page !== step.page) navigate(step.page);
    const n = TOUR_STEPS.length;
    const dots = TOUR_STEPS.map((_, i) => `<span class="${i === tour.index ? 'on' : ''}"></span>`).join('');
    renderTourCard({
        title: step.title,
        text: typeof step.text === 'function' ? step.text(phone) : step.text,
        progress: `<div class="tour-progress"><span class="tour-dots" aria-hidden="true">${dots}</span><span class="tour-count">${tour.index + 1} / ${n}</span></div>`,
        actions: step.final
            ? `<button class="btn btn-ghost" type="button" data-tour="prev">${icon('left', 'ic-sm')}Retour</button><button class="btn btn-primary" type="button" data-tour="done">Terminer</button>`
            : `${tour.index > 0 ? `<button class="btn btn-ghost" type="button" data-tour="prev" aria-label="Étape précédente">${icon('left', 'ic-sm')}</button>` : '<button class="btn btn-ghost" type="button" data-tour="close">Passer</button>'}
               <button class="btn btn-primary" type="button" data-tour="next">Suivant${icon('right', 'ic-sm')}</button>`,
        center: !step.target(phone)
    });
    // Laisser la page s'afficher avant de mesurer la zone à éclairer
    requestAnimationFrame(() => requestAnimationFrame(() => placeTour(true)));
    // La page peut encore se mettre en place (données chargées, conversation) : on remesure
    [350, 800, 1500].forEach(ms => setTimeout(() => placeTour(), ms));
}

function renderTourCard({ title, text, actions, progress = '', note = '', center = false }) {
    const card = tour.el.querySelector('.tour-card');
    card.innerHTML = `${progress}<h2 id="tourTitle">${title}</h2><p>${text}</p>
        ${note ? `<p class="tour-note">${note}</p>` : ''}<div class="tour-actions">${actions}</div>`;
    tour.el.classList.toggle('is-center', center);
    if (center) { setSpot(null); positionCard(null); }
    restartAnim(card, 'enter');
    setTimeout(() => card.querySelector('.btn-primary')?.focus({ preventScroll: true }), 60);
}

function tourTarget() {
    const step = TOUR_STEPS[tour.index];
    const sel = step && step.target(isPhoneLayout());
    const el = sel && $(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width && r.height ? el : null;
}

function placeTour(scroll = false) {
    if (!tour.el || !tour.started) return;
    const el = tourTarget();
    tour.el.classList.toggle('is-center', !el);
    if (!el) { setSpot(null); positionCard(null); return; }
    if (scroll) {
        const r0 = el.getBoundingClientRect();
        // Défiler seulement si la zone n'est pas entièrement visible (les zones fixées en bas, comme le champ des Messages, ne bougent pas)
        if (r0.top < 0 || r0.bottom > window.innerHeight) el.scrollIntoView({ block: 'center' });
    }
    const r = el.getBoundingClientRect();
    setSpot(r);
    positionCard(r);
}

function setSpot(r) {
    const spot = tour.el.querySelector('.tour-spot');
    if (!r) {
        Object.assign(spot.style, { left: '50%', top: '50%', width: '0px', height: '0px' });
        spot.classList.add('none');
        return;
    }
    const pad = 8;
    spot.classList.remove('none');
    Object.assign(spot.style, {
        left: `${Math.max(4, r.left - pad)}px`,
        top: `${Math.max(4, r.top - pad)}px`,
        width: `${Math.min(window.innerWidth - 8, r.width + pad * 2)}px`,
        height: `${r.height + pad * 2}px`
    });
}

/** Carte placée sous la zone éclairée, sinon au-dessus, à droite, à gauche ;
 *  en dernier recours, là où elle en cache le moins */
function positionCard(r) {
    const card = tour.el.querySelector('.tour-card');
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(380, vw - 32);
    card.style.width = `${w}px`;
    const h = card.offsetHeight;
    const m = 12;
    const gap = 16;
    const clampX = (x) => Math.min(Math.max(16, x), vw - w - 16);
    const clampY = (y) => Math.min(Math.max(m, y), vh - h - m);
    let pos;
    if (!r) pos = { left: (vw - w) / 2, top: Math.max(m, (vh - h) / 2) };
    else if (r.bottom + gap + h <= vh - m) pos = { left: clampX(r.left + r.width / 2 - w / 2), top: r.bottom + gap };
    else if (r.top - gap - h >= m) pos = { left: clampX(r.left + r.width / 2 - w / 2), top: r.top - gap - h };
    else if (r.right + gap + w <= vw - 16) pos = { left: r.right + gap, top: clampY(r.top) };
    else if (r.left - gap - w >= 16) pos = { left: r.left - gap - w, top: clampY(r.top) };
    else {
        // Zone très haute (téléphone) : en haut ou en bas de l'écran, selon ce qui masque le moins
        const top = { left: (vw - w) / 2, top: m };
        const bottom = { left: (vw - w) / 2, top: vh - h - m };
        const hidden = (p) => Math.max(0, Math.min(p.top + h, r.bottom) - Math.max(p.top, r.top));
        pos = hidden(bottom) <= hidden(top) ? bottom : top;
    }
    Object.assign(card.style, { left: `${pos.left}px`, top: `${pos.top}px` });
}
