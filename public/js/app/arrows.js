/* ============================================================
   Flèches dessinées à la main dans la conversation
   Avec le crayon (en-tête de la conversation), on trace au doigt
   une flèche qui part d'un message et arrive sur un autre : boucles,
   cœurs, zigzags… tout est permis, seuls le départ et l'arrivée
   comptent. Le tracé est adouci, la pointe posée dans l'axe de la
   fin du trait, et la flèche est coupée partout où elle passerait
   sur un élément (bulle, heure, humeur, carte…).
   - un trait commencé sur un message dessine ; commencé dans le
     vide, il fait défiler la conversation ;
   - près du haut ou du bas, la conversation défile toute seule ;
   - le mode crayon se ferme après chaque flèche ;
   - en mode crayon, toucher une de ses flèches permet de l'effacer
     (seul son auteur le peut) ;
   - aucune notification : l'autre la voit en ouvrant la conversation.
   Le tracé est enregistré par rapport aux deux messages reliés
   (voir lib/arrows.js) : chez l'autre, la forme s'étire pour que
   ses deux bouts retombent sur les bons messages.
   ============================================================ */

const ARROW_GAP = 5;          // espace laissé autour des éléments traversés
const ARROW_TIP = 12;         // dernier tronçon tout droit, dans l'axe de la pointe
const ARROW_REACH = 24;       // tolérance autour d'une bulle pour commencer / finir
const ARROW_EDGE = 36;        // zone de défilement automatique (haut et bas)
const ARROW_DWELL = 300;      // il faut y rester un instant : finir sur un message près du bord ne fait pas défiler
const arrowsUi = { drawing: false, ink: null, frame: 0, sel: null };
state.arrows = state.arrows || [];

const isDrawingArrows = () => arrowsUi.drawing;

/* ---------- Données ---------- */
async function loadArrows() {
    try {
        const data = await api('/api/chat/arrows');
        const temps = state.arrows.filter(a => typeof a.id === 'string');
        state.arrows = [...data.arrows, ...temps];
        scheduleArrows();
    } catch (e) { /* hors ligne : les flèches reviendront */ }
}

function receiveArrow(a) {
    if (state.arrows.some(x => x.id === a.id)) return;
    state.arrows.push(a);
    scheduleArrows();
}

function removeArrowLocal(id) {
    state.arrows = state.arrows.filter(a => a.id !== id);
    if (arrowsUi.sel === id) hideArrowErase();
    scheduleArrows();
}

/* ---------- Géométrie ---------- */
const arrowAnchorEl = (id) => $(`#chatBody [data-msg="${id}"]`)?.querySelector('.bubble, .chat-system-in') || null;
const r1 = (v) => Math.round(v * 10) / 10;
const pt = (p) => `${r1(p[0])} ${r1(p[1])}`;
const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const lerpPt = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
const growRect = (r, g) => ({ left: r.left - g, right: r.right + g, top: r.top - g, bottom: r.bottom + g });
const inRect = (p, r) => p[0] > r.left && p[0] < r.right && p[1] > r.top && p[1] < r.bottom;

function bodyRelFn(body) {
    const b = body.getBoundingClientRect();
    return (r) => ({
        left: r.left - b.left + body.scrollLeft, right: r.right - b.left + body.scrollLeft,
        top: r.top - b.top + body.scrollTop, bottom: r.bottom - b.top + body.scrollTop
    });
}

/** Simplification d'un tracé (Ramer-Douglas-Peucker) : garde la forme, retire les tremblements */
function simplifyPath(pts, eps) {
    if (pts.length < 3) return pts.slice();
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
        const [i, j] = stack.pop();
        const [ax, ay] = pts[i];
        const [bx, by] = pts[j];
        const len = Math.hypot(bx - ax, by - ay) || 1;
        let best = -1, far = 0;
        for (let k = i + 1; k < j; k++) {
            const d = Math.abs((bx - ax) * (ay - pts[k][1]) - (ax - pts[k][0]) * (by - ay)) / len;
            if (d > far) { far = d; best = k; }
        }
        if (far > eps && best > 0) { keep[best] = 1; stack.push([i, best], [best, j]); }
    }
    return pts.filter((_, k) => keep[k]);
}

/** Courbe douce passant par tous les points (Catmull-Rom → Bézier) */
function smoothD(pts) {
    let d = `M${pt(pts[0])}`;
    if (pts.length === 2) return `${d} L${pt(pts[1])}`;
    for (let k = 0; k < pts.length - 1; k++) {
        const p0 = pts[k - 1] || pts[k];
        const p1 = pts[k];
        const p2 = pts[k + 1];
        const p3 = pts[k + 2] || p2;
        const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
        const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
        d += ` C${pt(c1)} ${pt(c2)} ${pt(p2)}`;
    }
    return d;
}

/** Tracé avec la pointe : les derniers pixels sont tout droits, la pointe suit leur direction */
function arrowD(pts) {
    let acc = 0;
    for (let k = pts.length - 1; k > 0; k--) {
        const seg = dist(pts[k], pts[k - 1]);
        if (acc + seg >= ARROW_TIP) {
            const q = lerpPt(pts[k], pts[k - 1], (ARROW_TIP - acc) / seg);
            const body = [...pts.slice(0, k), q];
            const end = pts[pts.length - 1];
            return body.length >= 2 ? `${smoothD(body)} L${pt(end)}` : `M${pt(q)} L${pt(end)}`;
        }
        acc += seg;
    }
    return `M${pt(pts[0])} L${pt(pts[pts.length - 1])}`;
}

/** Point où un segment sort d'un rectangle (pIn dedans, pOut dehors) */
function exitPoint(pIn, pOut, r) {
    let lo = 0, hi = 1;
    for (let k = 0; k < 14; k++) {
        const mid = (lo + hi) / 2;
        if (inRect(lerpPt(pIn, pOut, mid), r)) lo = mid; else hi = mid;
    }
    return lerpPt(pIn, pOut, hi);
}

/** Retire le début (sur le message de départ) et la fin (sur le message d'arrivée) */
function trimArrow(pts, ra, rb) {
    const A = growRect(ra, ARROW_GAP + 1);
    const B = growRect(rb, ARROW_GAP + 1);
    let i = 0;
    while (i < pts.length && inRect(pts[i], A)) i++;
    let j = pts.length - 1;
    while (j >= 0 && inRect(pts[j], B)) j--;
    if (i > j) return null;
    const out = pts.slice(i, j + 1);
    if (i > 0) out.unshift(exitPoint(pts[i - 1], pts[i], A));
    if (j < pts.length - 1) out.push(exitPoint(pts[j + 1], pts[j], B));
    return out;
}

/** Tracé enregistré → points à l'écran, étirés pour retomber sur les deux messages */
function placeArrow(arrow, rel, width) {
    const A = arrowAnchorEl(arrow.from_id);
    const B = arrowAnchorEl(arrow.to_id);
    if (!A || !B) return null;
    const ra = rel(A.getBoundingClientRect());
    const rb = rel(B.getBoundingClientRect());
    const sh = arrow.shape;
    // Chez l'autre, la conversation est en miroir (ses messages à gauche sont les nôtres à droite) :
    // la flèche aussi, pour retomber exactement sur les mêmes messages
    const flip = arrow.user_id !== state.user?.id;
    const fx = (v) => (flip ? 1 - v : v);
    const ax = ra.left + fx(sh.a[0]) * (ra.right - ra.left);
    const ay = ra.top + sh.a[1] * (ra.bottom - ra.top);
    const bx = rb.left + fx(sh.b[0]) * (rb.right - rb.left);
    const by = rb.top + sh.b[1] * (rb.bottom - rb.top);
    let s = 1;
    if (Math.abs(sh.dy) >= 24) {
        s = (by - ay) / sh.dy;
        if (!(s > 0.25 && s < 4)) s = 1;
    }
    const raw = sh.p.map(([x, y]) => [fx(x) * width, ay + y * s]);
    // Recalage progressif : le début sur le départ, la fin sur l'arrivée
    const n = raw.length;
    const d0 = [ax - raw[0][0], ay - raw[0][1]];
    const d1 = [bx - raw[n - 1][0], by - raw[n - 1][1]];
    const cum = [0];
    for (let k = 1; k < n; k++) cum.push(cum[k - 1] + dist(raw[k], raw[k - 1]));
    const total = cum[n - 1] || 1;
    const pts = raw.map((p, k) => {
        const u = cum[k] / total;
        return [p[0] + d0[0] + (d1[0] - d0[0]) * u, p[1] + d0[1] + (d1[1] - d0[1]) * u];
    });
    return { pts, ra, rb };
}

/* ---------- Dessin des flèches enregistrées ---------- */
function scheduleArrows() {
    if (arrowsUi.frame) return;
    arrowsUi.frame = requestAnimationFrame(() => { arrowsUi.frame = 0; drawArrows(); });
}

function arrowLabel(a) {
    const ex = (id) => {
        const m = state.messages.find(x => String(x.id) === String(id));
        return m ? `« ${messageExcerpt(m, 50)} »` : 'un message';
    };
    const who = a.user_id === state.user?.id ? 'Vous avez relié' : `${partnerName()} a relié`;
    return `${who} ${ex(a.from_id)} à ${ex(a.to_id)}`;
}

function drawArrows() {
    const body = $('#chatBody');
    if (!body || state.page !== 'chat') return;
    body.querySelector('.chat-arrows')?.remove();
    if (!state.arrows.length) return;
    const rel = bodyRelFn(body);
    const width = body.clientWidth;
    const me = state.user?.id;

    let lines = '';
    let hits = '';
    const labels = [];
    state.arrows.forEach(a => {
        const placed = placeArrow(a, rel, width);
        if (!placed) return;
        const pts = trimArrow(placed.pts, placed.ra, placed.rb);
        if (!pts || pts.length < 2) return;
        const d = arrowD(pts);
        const mine = a.user_id === me;
        const cls = `${mine ? 'mine' : 'theirs'}${arrowsUi.sel === a.id ? ' selected' : ''}`;
        lines += `<path class="arrow-line ${cls}" d="${d}" marker-end="url(#ARROWID${mine ? 'm' : 't'})"/><circle class="arrow-dot ${cls}" cx="${r1(pts[0][0])}" cy="${r1(pts[0][1])}" r="2.2"/>`;
        if (mine && arrowsUi.drawing && typeof a.id === 'number') hits += `<path class="arrow-hit" data-arrow="${a.id}" d="${d}"/>`;
        labels.push(arrowLabel(a));
    });
    if (!lines) return;

    // Éléments à ne jamais recouvrir : la flèche y est coupée et reprend juste après
    const holes = $$('.bubble, .msg-meta, .rx-row:not(:empty), .msg-avatar .avatar, .chat-system-in, .qotd-chat, .chat-day span, .chat-unread span, .chat-older, .msg-more, .typing', body)
        .map(el => rel(el.getBoundingClientRect()))
        .filter(r => r.right > r.left && r.bottom > r.top)
        .map(o => `<rect x="${r1(o.left - ARROW_GAP)}" y="${r1(o.top - ARROW_GAP)}" width="${r1(o.right - o.left + ARROW_GAP * 2)}" height="${r1(o.bottom - o.top + ARROW_GAP * 2)}" rx="8"/>`)
        .join('');

    const id = `arrows${Date.now()}`;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'chat-arrows');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Flèches dessinées : ${labels.join(' ; ')}`);
    svg.setAttribute('width', body.scrollWidth);
    svg.setAttribute('height', body.scrollHeight);
    const marker = (k) => `<marker id="${id}${k}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M1 1 L9 5 L1 9" class="arrow-head ${k === 'm' ? 'mine' : 'theirs'}"/></marker>`;
    svg.innerHTML = `<defs>${marker('m')}${marker('t')}
        <mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${body.scrollWidth}" height="${body.scrollHeight}">
            <rect width="100%" height="100%" fill="#fff"/><g fill="#000">${holes}</g>
        </mask></defs>
        <g mask="url(#${id})">${lines.replace(/ARROWID/g, id)}</g>${hits}`;
    body.append(svg);
}

/* ---------- Mode crayon ---------- */
function setDrawing(on) {
    arrowsUi.drawing = on;
    $('#chatBox').classList.toggle('drawing', on);
    $('#drawBar').classList.toggle('hidden', !on);
    const btn = $('#chatDraw');
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
    if (!on) { cancelInk(); hideArrowErase(); }
    scheduleArrows();
}

/** Message (et sa bulle) sous le doigt, avec un peu de tolérance autour de la bulle */
function arrowTargetAt(x, y) {
    const el = document.elementFromPoint(x, y);
    const row = el?.closest('#chatBody [data-msg]:not(.pending):not(.typing-row)');
    if (!row || !/^\d+$/.test(row.dataset.msg)) return null;
    const anchor = row.querySelector('.bubble, .chat-system-in');
    if (!anchor) return null;
    const r = anchor.getBoundingClientRect();
    if (!inRect([x, y], growRect(r, ARROW_REACH))) return null;
    return { id: Number(row.dataset.msg) };
}

function contentPoint(body, x, y) {
    const b = body.getBoundingClientRect();
    return [x - b.left + body.scrollLeft, y - b.top + body.scrollTop];
}

function startInk(e, from) {
    const body = $('#chatBody');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'chat-ink');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', body.scrollWidth);
    svg.setAttribute('height', body.scrollHeight);
    svg.innerHTML = '<path/>';
    body.append(svg);
    arrowsUi.ink = { from, pid: e.pointerId, pts: [contentPoint(body, e.clientX, e.clientY)], x: e.clientX, y: e.clientY, svg, raf: 0 };
    try { body.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    navigator.vibrate?.(8);
    autoScrollInk();
}

function addInkPoint(x, y) {
    const ink = arrowsUi.ink;
    const body = $('#chatBody');
    const p = contentPoint(body, x, y);
    if (dist(p, ink.pts[ink.pts.length - 1]) < 2) return;
    ink.pts.push(p);
}

function paintInk() {
    const ink = arrowsUi.ink;
    if (!ink) return;
    const body = $('#chatBody');
    if (!ink.svg.isConnected) body.append(ink.svg);
    ink.svg.setAttribute('width', body.scrollWidth);
    ink.svg.setAttribute('height', body.scrollHeight);
    const pts = ink.pts.length > 2 ? simplifyPath(ink.pts, 0.8) : ink.pts;
    ink.svg.firstChild.setAttribute('d', pts.length > 1 ? smoothD(pts) : `M${pt(pts[0])} l0.1 0`);
}

/** Près du haut ou du bas : la conversation défile, le trait continue */
function autoScrollInk() {
    const ink = arrowsUi.ink;
    if (!ink) return;
    const body = $('#chatBody');
    const r = body.getBoundingClientRect();
    let v = 0;
    if (ink.y < r.top + ARROW_EDGE) v = -Math.ceil(((r.top + ARROW_EDGE - ink.y) / ARROW_EDGE) * 14);
    else if (ink.y > r.bottom - ARROW_EDGE) v = Math.ceil(((ink.y - (r.bottom - ARROW_EDGE)) / ARROW_EDGE) * 14);
    if (!v) ink.edgeSince = 0;
    else if (!ink.edgeSince) ink.edgeSince = performance.now();
    if (v && performance.now() - ink.edgeSince > ARROW_DWELL) {
        const before = body.scrollTop;
        body.scrollTop += v;
        if (body.scrollTop !== before) { addInkPoint(ink.x, ink.y); paintInk(); }
    }
    ink.raf = requestAnimationFrame(autoScrollInk);
}

function cancelInk(fade = false) {
    const ink = arrowsUi.ink;
    if (!ink) return;
    arrowsUi.ink = null;
    cancelAnimationFrame(ink.raf);
    if (fade && !lessMotion()) {
        ink.svg.classList.add('fade');
        setTimeout(() => ink.svg.remove(), 400);
    } else {
        ink.svg.remove();
    }
}

function inkLength(pts) {
    let l = 0;
    for (let k = 1; k < pts.length; k++) l += dist(pts[k], pts[k - 1]);
    return l;
}

async function finishInk(e) {
    const ink = arrowsUi.ink;
    if (!ink) return;
    addInkPoint(e.clientX, e.clientY);
    const to = arrowTargetAt(e.clientX, e.clientY);
    if (!to || to.id === ink.from.id || ink.pts.length < 3) {
        const long = inkLength(ink.pts) > 40;
        cancelInk(true);
        if (long && !to) toast('Terminez la flèche sur un message', 'hint');
        return;
    }
    const body = $('#chatBody');
    const rel = bodyRelFn(body);
    const A = arrowAnchorEl(ink.from.id);
    const B = arrowAnchorEl(to.id);
    if (!A || !B) { cancelInk(true); return; }
    const ra = rel(A.getBoundingClientRect());
    const rb = rel(B.getBoundingClientRect());
    const first = ink.pts[0];
    const last = ink.pts[ink.pts.length - 1];
    const frac = (p, r) => [
        Math.max(-0.4, Math.min(1.4, (p[0] - r.left) / Math.max(1, r.right - r.left))),
        Math.max(-0.4, Math.min(1.4, (p[1] - r.top) / Math.max(1, r.bottom - r.top)))
    ];
    const width = body.clientWidth;
    let eps = 1.2;
    let simple = simplifyPath(ink.pts, eps);
    while (simple.length > 380) { eps *= 1.5; simple = simplifyPath(ink.pts, eps); }
    const shape = {
        a: frac(first, ra), b: frac(last, rb), w: width, dy: last[1] - first[1],
        p: simple.map(([x, y]) => [x / width, y - first[1]])
    };
    const temp = { id: `tmp${Date.now()}`, user_id: state.user.id, from_id: ink.from.id, to_id: to.id, shape };
    state.arrows.push(temp);
    cancelInk();
    navigator.vibrate?.(10);
    setDrawing(false);
    try {
        const saved = await api('/api/chat/arrows', { method: 'POST', body: { from: temp.from_id, to: temp.to_id, shape } });
        state.arrows = state.arrows.filter(a => a !== temp);
        receiveArrow(saved);
    } catch (err) {
        state.arrows = state.arrows.filter(a => a !== temp);
        scheduleArrows();
        toast(err.message, 'error');
    }
}

/* ---------- Effacer une de ses flèches ---------- */
function showArrowErase(id, e) {
    hideArrowErase();
    const body = $('#chatBody');
    arrowsUi.sel = id;
    const [x, y] = contentPoint(body, e.clientX, e.clientY);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'arrow-erase';
    btn.innerHTML = `${icon('trash', 'ic-sm')}<span>Effacer</span>`;
    btn.style.left = `${Math.max(60, Math.min(body.clientWidth - 60, x))}px`;
    btn.style.top = `${Math.max(body.scrollTop + 56, Math.min(body.scrollTop + body.clientHeight - 8, y))}px`;
    btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        hideArrowErase();
        try {
            await api(`/api/chat/arrows/${id}`, { method: 'DELETE' });
            removeArrowLocal(id);
            toast('Flèche effacée');
        } catch (err) { toast(err.message, 'error'); }
    });
    body.append(btn);
    scheduleArrows();
}

function hideArrowErase() {
    $('#chatBody .arrow-erase')?.remove();
    if (arrowsUi.sel !== null) { arrowsUi.sel = null; scheduleArrows(); }
}

/* ---------- Branchements ---------- */
(function bindArrows() {
    const body = $('#chatBody');
    if (!body) return;

    $('#chatDraw').addEventListener('click', () => {
        setDrawing(!arrowsUi.drawing);
        if (arrowsUi.drawing) $('#chatInput').blur();
    });
    $('#drawDone').addEventListener('click', () => setDrawing(false));
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && arrowsUi.drawing) { e.stopPropagation(); setDrawing(false); }
    }, true);

    body.addEventListener('pointerdown', (e) => {
        if (!arrowsUi.drawing || arrowsUi.ink || (e.pointerType === 'mouse' && e.button !== 0)) return;
        if (e.target.closest('.arrow-erase')) return;
        const hit = e.target.closest('.arrow-hit');
        if (hit) {
            e.preventDefault();
            e.stopPropagation();
            showArrowErase(Number(hit.dataset.arrow), e);
            return;
        }
        hideArrowErase();
        const from = arrowTargetAt(e.clientX, e.clientY);
        if (!from) return; // dans le vide : la conversation défile normalement
        e.preventDefault();
        e.stopPropagation();
        startInk(e, from);
    }, true);
    body.addEventListener('pointermove', (e) => {
        const ink = arrowsUi.ink;
        if (!ink || e.pointerId !== ink.pid) return;
        e.preventDefault();
        const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        (list.length ? list : [e]).forEach(ev => addInkPoint(ev.clientX, ev.clientY));
        ink.x = e.clientX;
        ink.y = e.clientY;
        paintInk();
    }, true);
    body.addEventListener('pointerup', (e) => {
        if (arrowsUi.ink && e.pointerId === arrowsUi.ink.pid) finishInk(e);
    }, true);
    body.addEventListener('pointercancel', (e) => {
        if (arrowsUi.ink && e.pointerId === arrowsUi.ink.pid) cancelInk(true);
    }, true);
    // Pas de sélection de texte ni de loupe pendant le dessin
    body.addEventListener('selectstart', (e) => { if (arrowsUi.drawing) e.preventDefault(); });
    body.addEventListener('touchmove', (e) => { if (arrowsUi.ink && e.cancelable) e.preventDefault(); }, { passive: false });

    // Redessiner quand la conversation change (nouveau message, réaction, taille, rotation…)
    const ours = (n) => n.classList && (n.classList.contains('chat-arrows') || n.classList.contains('chat-ink') || n.classList.contains('arrow-erase'));
    if (window.ResizeObserver) new ResizeObserver(() => scheduleArrows()).observe(body);
    new MutationObserver((list) => {
        if (list.every(m => [...m.addedNodes, ...m.removedNodes].every(ours))) return;
        if (arrowsUi.ink) paintInk();
        scheduleArrows();
    }).observe(body, { childList: true, subtree: true });
    window.addEventListener('resize', scheduleArrows);
})();
