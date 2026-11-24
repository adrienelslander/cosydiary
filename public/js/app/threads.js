/* ============================================================
   Fils de réponses : de vraies flèches
   Chaque réponse est reliée au message qu'elle cite par une
   flèche dessinée dans la marge gauche de la conversation :
   elle part de la réponse, remonte, et pointe le message cité.
   - les flèches d'un même fil (réponse à une réponse…) partagent
     la même ligne et se fondent ;
   - des fils différents qui se chevauchent prennent des lignes
     parallèles ;
   - une flèche est coupée là où elle croiserait un élément
     (bulle, carte, ligne d'humeur…), sans jamais le recouvrir.
   Message cité absent (pas encore chargé) : la mention texte
   d'origine reste affichée à la place.
   ============================================================ */

const THREAD_LANE0 = 5;      // position de la première ligne (px depuis le bord gauche)
const THREAD_LANE_GAP = 5;   // écart entre deux lignes
const THREAD_LANES = 3;
const THREAD_GAP = 5;        // espace laissé autour des éléments traversés
const THREAD_HEAD = 10;      // dernier tronçon tout droit : le trait arrive dans l'axe de la pointe, sans toucher ses branches
let threadsFrame = 0;

function scheduleReplyThreads() {
    if (threadsFrame) return;
    threadsFrame = requestAnimationFrame(() => { threadsFrame = 0; drawReplyThreads(); });
}

function drawReplyThreads() {
    const body = $('#chatBody');
    if (!body || state.page !== 'chat') return;
    body.querySelector('.reply-threads')?.remove();
    const bodyRect = body.getBoundingClientRect();
    const rel = (r) => ({
        left: r.left - bodyRect.left + body.scrollLeft, right: r.right - bodyRect.left + body.scrollLeft,
        top: r.top - bodyRect.top + body.scrollTop, bottom: r.bottom - bodyRect.top + body.scrollTop
    });
    const anchorOf = (row) => row.querySelector('.bubble, .chat-system-in');

    // Liens réponse → message cité (seulement si les deux sont affichés)
    const links = [];
    $$('.msg[data-msg] .msg-reply', body).forEach(ref => {
        const row = ref.closest('[data-msg]');
        const target = ref.dataset.id && body.querySelector(`[data-msg="${ref.dataset.id}"]`);
        const a = anchorOf(row);
        const b = target && anchorOf(target);
        ref.classList.toggle('visible', !(a && b)); // pas de flèche possible : la mention reste
        if (!(a && b)) return;
        const ra = rel(a.getBoundingClientRect());
        const rb = rel(b.getBoundingClientRect());
        // La flèche s'arrête avant l'avatar s'il est à côté de la bulle (sinon la pointe serait cachée)
        const edge = (r, rowEl) => {
            const y = (r.top + r.bottom) / 2;
            const av = rowEl.querySelector('.msg-avatar .avatar');
            const ar = av && rel(av.getBoundingClientRect());
            return ar && ar.right > ar.left && y >= ar.top - THREAD_GAP && y <= ar.bottom + THREAD_GAP ? Math.min(r.left, ar.left) : r.left;
        };
        // Réponse juste après le message cité, de l'autre côté : une courbe directe (pas de détour par la marge)
        let between = false;
        for (let n = target.nextElementSibling; n && n !== row; n = n.nextElementSibling) {
            if (n.matches('[data-msg], .qotd-chat, .typing-row')) { between = true; break; }
        }
        // Bulles de chaque côté : courbe en travers ; sinon (même côté, longs messages) : petit crochet collé à gauche
        const direct = between ? null : ra.left - rb.right > 40 ? 'across' : 'hook';
        links.push({ from: row.dataset.msg, to: target.dataset.msg, direct, a: { ...ra, left: edge(ra, row) }, b: { ...rb, left: edge(rb, target) } });
    });
    if (!links.length) return;

    // Fils : ensembles de messages reliés entre eux
    const parent = new Map();
    const find = (x) => { while (parent.get(x) !== x) x = parent.get(x); return x; };
    const add = (x) => { if (!parent.has(x)) parent.set(x, x); };
    const laneLinks = links.filter(l => !l.direct);
    laneLinks.forEach(l => { add(l.from); add(l.to); parent.set(find(l.from), find(l.to)); });
    const threads = new Map();
    laneLinks.forEach(l => {
        const k = find(l.from);
        const t = threads.get(k) || { top: Infinity, bottom: -Infinity, links: [] };
        t.top = Math.min(t.top, l.b.top); t.bottom = Math.max(t.bottom, l.a.bottom);
        t.links.push(l);
        threads.set(k, t);
    });
    // Une ligne par fil ; deux fils qui se chevauchent n'ont pas la même
    const laneEnds = [];
    [...threads.values()].sort((x, y) => x.top - y.top).forEach(t => {
        let lane = laneEnds.findIndex(end => end < t.top - 8);
        if (lane === -1) lane = laneEnds.length < THREAD_LANES ? laneEnds.length : laneEnds.indexOf(Math.min(...laneEnds));
        laneEnds[lane] = t.bottom;
        t.x = THREAD_LANE0 + lane * THREAD_LANE_GAP;
    });

    // Éléments à ne jamais traverser
    const obstacles = $$('.bubble, .msg-meta, .rx-row:not(:empty), .msg-avatar .avatar, .chat-system-in, .qotd-chat, .chat-day span, .chat-unread span, .chat-older, .msg-more, .typing', body)
        .map(el => rel(el.getBoundingClientRect()))
        .filter(r => r.right > r.left && r.bottom > r.top);

    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'reply-threads');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', body.scrollWidth);
    svg.setAttribute('height', body.scrollHeight);
    const maskId = `threadMask${Date.now()}`;
    const R = 7; // rayon des coins
    let paths = '';
    threads.forEach(t => {
        t.links.forEach(l => {
            const y1 = (l.a.top + l.a.bottom) / 2;         // départ : la réponse
            const y2 = (l.b.top + l.b.bottom) / 2;         // arrivée : le message cité
            const x1 = l.a.left - 6;
            const x2 = l.b.left - 7;
            const x = t.x;
            const r = Math.min(R, Math.abs(y1 - y2) / 2, Math.max(0, x1 - x), Math.max(0, x2 - x - THREAD_HEAD));
            const up = y2 < y1 ? -1 : 1;
            paths += `<path d="M${x1} ${y1} H${x + r} Q${x} ${y1} ${x} ${y1 + up * r} V${y2 - up * r} Q${x} ${y2} ${x + r} ${y2} H${x2}" marker-end="url(#${maskId}a)"/>`;
            paths += `<circle cx="${x1}" cy="${y1}" r="2"/>`;
        });
    });
    // Courbes directes : de la réponse vers la fin du message cité, juste au-dessus
    links.filter(l => l.direct).forEach(l => {
        const y1 = (l.a.top + l.a.bottom) / 2;
        const y2 = (l.b.top + l.b.bottom) / 2;
        const x1 = l.a.left - 6;
        if (l.direct === 'hook') {
            const x2 = l.b.left - 7;
            const bulge = Math.max(2, Math.min(x1, x2) - 22);
            const xe = x2 - THREAD_HEAD;
            paths += `<path d="M${x1} ${y1} C${bulge} ${y1} ${bulge} ${y2} ${xe} ${y2} H${x2}" marker-end="url(#${maskId}a)"/>`;
        } else {
            const x2 = l.b.right + 9;
            const xe = x2 + THREAD_HEAD;
            const pull = Math.max(0, Math.min(60, (x1 - xe) / 2));
            paths += `<path d="M${x1} ${y1} C${x1 - pull} ${y1} ${xe + pull} ${y2} ${xe} ${y2} H${x2}" marker-end="url(#${maskId}a)"/>`;
        }
        paths += `<circle cx="${x1}" cy="${y1}" r="2"/>`;
    });
    // Le masque efface la flèche partout où elle croiserait un élément
    const holes = obstacles.map(o => `<rect x="${o.left - THREAD_GAP}" y="${o.top - THREAD_GAP}" width="${o.right - o.left + THREAD_GAP * 2}" height="${o.bottom - o.top + THREAD_GAP * 2}" rx="8"/>`).join('');
    svg.innerHTML = `<defs>
        <marker id="${maskId}a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M1 1 L9 5 L1 9" class="thread-head"/></marker>
        <mask id="${maskId}" maskUnits="userSpaceOnUse" x="0" y="0" width="${body.scrollWidth}" height="${body.scrollHeight}">
            <rect width="100%" height="100%" fill="#fff"/><g fill="#000">${holes}</g>
        </mask></defs>
        <g class="thread-lines" mask="url(#${maskId})">${paths}</g>`;
    body.append(svg);
}

// Redessiner quand la conversation change (nouveau message, réaction, taille, rotation…)
(function watchThreads() {
    const body = $('#chatBody');
    if (!body) return;
    if (window.ResizeObserver) new ResizeObserver(() => scheduleReplyThreads()).observe(body);
    new MutationObserver((list) => {
        // Nos propres flèches ne déclenchent pas de nouveau dessin
        const ours = list.every(m => [...m.addedNodes, ...m.removedNodes].every(n => n.classList?.contains('reply-threads')));
        if (!ours) scheduleReplyThreads();
    }).observe(body, { childList: true, subtree: true });
    window.addEventListener('resize', scheduleReplyThreads);
})();
