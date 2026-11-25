/* ============================================================
   Flèches dessinées à la main dans la conversation
   Geste direct, sans mode à activer :
   - on maintient un message un court instant : il se soulève ;
   - on glisse : la flèche se trace sous le doigt (boucles, cœurs,
     zigzags… tout est permis) ; on relâche sur un autre message ;
   - relâcher sans avoir bougé ouvre les actions du message ;
   - un glissé rapide, lui, fait défiler la conversation ;
   - à la souris : cliquer sur un message et glisser.
   Le tracé est rééchantillonné puis lissé (le tremblement du doigt
   disparaît, la forme reste), la pointe suit la fin du trait, et la
   flèche est coupée partout où elle passerait sur un élément.
   Toucher une de ses flèches (dans un espace libre) propose de
   l'effacer ; seul son auteur le peut. Aucune notification.
   Le tracé est enregistré par rapport aux deux messages reliés
   (voir lib/arrows.js) : chez l'autre, il s'étire pour retomber sur
   les bons messages, en miroir (sa conversation est inversée).
   ============================================================ */

const ARROW_GAP = 5;          // espace laissé autour des éléments traversés
const ARROW_TIP = 12;         // dernier tronçon tout droit, dans l'axe de la pointe
const ARROW_REACH = 24;       // tolérance autour d'une bulle pour commencer / finir
const ARROW_HOLD = 320;       // appui avant que le message se soulève (ms)
const ARROW_EDGE = 36;        // zone de défilement automatique (haut et bas)
const ARROW_DWELL = 300;      // il faut y rester un instant : finir sur un message près du bord ne fait pas défiler
const arrowsUi = { ink: null, hold: null, frame: 0, sel: null, shapes: [] };
state.arrows = state.arrows || [];

/** Un appui long ou un tracé est en cours (les autres gestes du message s'effacent) */
const isInking = () => !!(arrowsUi.ink || arrowsUi.hold?.armed);

/* ---------- Données ---------- */
async function loadArrows() {
    try {
        const data = await api('/api/chat/arrows');
        const temps = state.arrows.filter(a => typeof a.id === 'string');
        state.arrows = [...data.arrows, ...temps];
        scheduleArrows();
        arrowTipOnce();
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

/** Points espacés régulièrement le long du tracé */
function resamplePath(pts, step) {
    const out = [pts[0]];
    let need = step;
    for (let k = 1; k < pts.length; k++) {
        const a = pts[k - 1];
        const b = pts[k];
        const len = dist(a, b);
        let at = need;
        while (at <= len) { out.push(lerpPt(a, b, at / len)); at += step; }
        need = at - len;
    }
    const last = pts[pts.length - 1];
    if (dist(out[out.length - 1], last) > step * 0.35) out.push(last); else out[out.length - 1] = last;
    return out;
}

/**
 * Lissage gaussien. Aux deux bouts, le tracé est prolongé par symétrie (point opposé
 * par rapport à l'extrémité) : les bouts restent exactement en place et sont lissés
 * comme le reste — plus de petit crochet au départ ni à l'arrivée.
 */
function gaussPath(pts, sigma) {
    const n = pts.length;
    if (n < 3 || sigma <= 0) return pts;
    const R = Math.min(Math.ceil(sigma * 2.5), n - 1);
    const w = Array.from({ length: R + 1 }, (_, i) => Math.exp(-(i * i) / (2 * sigma * sigma)));
    const at = (i) => {
        if (i < 0) { const q = pts[-i]; return [2 * pts[0][0] - q[0], 2 * pts[0][1] - q[1]]; }
        if (i > n - 1) { const q = pts[2 * (n - 1) - i]; return [2 * pts[n - 1][0] - q[0], 2 * pts[n - 1][1] - q[1]]; }
        return pts[i];
    };
    return pts.map((p, i) => {
        if (i === 0 || i === n - 1) return p;
        let sx = 0, sy = 0, sw = 0;
        for (let j = -R; j <= R; j++) {
            const q = at(i + j);
            const k = w[Math.abs(j)];
            sx += q[0] * k; sy += q[1] * k; sw += k;
        }
        return [sx / sw, sy / sw];
    });
}

/**
 * Tracé du doigt → courbe propre : points réguliers tous les 3 px, deux passes de lissage
 * (≈ 18 px), puis simplification très fine (la forme reste, le tremblement disparaît).
 */
function smoothStroke(pts, sigma = 4.5) {
    if (pts.length < 3) return pts.slice();
    const even = resamplePath(pts, 3);
    return simplifyPath(gaussPath(gaussPath(even, sigma), sigma * 0.6), 0.2);
}

/** Courbe passant par tous les points, sans bosse ni boucle parasite (Catmull-Rom centripète → Bézier) */
function smoothD(pts) {
    let d = `M${pt(pts[0])}`;
    if (pts.length === 2) return `${d} L${pt(pts[1])}`;
    const len = (a, b) => Math.max(1e-3, Math.sqrt(dist(a, b)));
    for (let k = 0; k < pts.length - 1; k++) {
        const p1 = pts[k];
        const p2 = pts[k + 1];
        const p0 = pts[k - 1] || [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
        const p3 = pts[k + 2] || [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
        const d1 = len(p0, p1), d2 = len(p1, p2), d3 = len(p2, p3);
        const c1 = [0, 1].map(i => (d1 * d1 * p2[i] - d2 * d2 * p0[i] + (2 * d1 * d1 + 3 * d1 * d2 + d2 * d2) * p1[i]) / (3 * d1 * (d1 + d2)));
        const c2 = [0, 1].map(i => (d3 * d3 * p1[i] - d2 * d2 * p3[i] + (2 * d3 * d3 + 3 * d3 * d2 + d2 * d2) * p2[i]) / (3 * d3 * (d3 + d2)));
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
    arrowsUi.shapes = [];
    if (!state.arrows.length) return;
    const rel = bodyRelFn(body);
    const width = body.clientWidth;
    const me = state.user?.id;

    let lines = '';
    arrowsUi.shapes = [];
    const labels = [];
    state.arrows.forEach(a => {
        const placed = placeArrow(a, rel, width);
        if (!placed) return;
        const pts = trimArrow(smoothStroke(placed.pts, 2.5), placed.ra, placed.rb);
        if (!pts || pts.length < 2) return;
        const d = arrowD(pts);
        const mine = a.user_id === me;
        const cls = `${mine ? 'mine' : 'theirs'}${arrowsUi.sel === a.id ? ' selected' : ''}`;
        lines += `<path class="arrow-line ${cls}" d="${d}" marker-end="url(#ARROWID${mine ? 'm' : 't'})"/><circle class="arrow-dot ${cls}" cx="${r1(pts[0][0])}" cy="${r1(pts[0][1])}" r="2.2"/>`;
        if (mine && typeof a.id === 'number') arrowsUi.shapes.push({ id: a.id, pts });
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
        <g mask="url(#${id})">${lines.replace(/ARROWID/g, id)}</g>`;
    body.append(svg);
}

/* ---------- Tracer ---------- */
/** Message (et sa bulle) sous le doigt, avec un peu de tolérance autour de la bulle */
function arrowTargetAt(x, y) {
    const el = document.elementFromPoint(x, y);
    const row = el?.closest('#chatBody [data-msg]:not(.pending):not(.typing-row)');
    if (!row || !/^\d+$/.test(row.dataset.msg)) return null;
    const anchor = row.querySelector('.bubble, .chat-system-in');
    if (!anchor) return null;
    const r = anchor.getBoundingClientRect();
    if (!inRect([x, y], growRect(r, ARROW_REACH))) return null;
    return { id: Number(row.dataset.msg), row };
}

function contentPoint(body, x, y) {
    const b = body.getBoundingClientRect();
    return [x - b.left + body.scrollLeft, y - b.top + body.scrollTop];
}

function startInk(from, x, y) {
    const body = $('#chatBody');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'chat-ink');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = '<path/>';
    body.append(svg);
    arrowsUi.ink = { from, pts: [contentPoint(body, x, y)], x, y, svg, raf: 0, edgeSince: 0 };
    document.addEventListener('selectstart', preventSelect);
    window.getSelection()?.removeAllRanges();
    hideArrowErase();
    autoScrollInk();
}

const preventSelect = (e) => e.preventDefault();

function addInkPoint(x, y) {
    const ink = arrowsUi.ink;
    const p = contentPoint($('#chatBody'), x, y);
    if (dist(p, ink.pts[ink.pts.length - 1]) < 1.5) return;
    ink.pts.push(p);
}

function moveInk(x, y, list) {
    const ink = arrowsUi.ink;
    (list && list.length ? list : [{ clientX: x, clientY: y }]).forEach(ev => addInkPoint(ev.clientX, ev.clientY));
    ink.x = x;
    ink.y = y;
    paintInk();
}

function paintInk() {
    const ink = arrowsUi.ink;
    if (!ink) return;
    const body = $('#chatBody');
    if (!ink.svg.isConnected) body.append(ink.svg);
    ink.svg.setAttribute('width', body.scrollWidth);
    ink.svg.setAttribute('height', body.scrollHeight);
    const pts = smoothStroke(ink.pts);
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
    document.removeEventListener('selectstart', preventSelect);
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

async function finishInk(x, y) {
    const ink = arrowsUi.ink;
    if (!ink) return;
    addInkPoint(x, y);
    const to = arrowTargetAt(x, y);
    if (!to || to.id === ink.from.id || inkLength(ink.pts) < 12) {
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
    const smooth = smoothStroke(ink.pts);
    const first = smooth[0];
    const last = smooth[smooth.length - 1];
    const frac = (p, r) => [
        Math.max(-0.4, Math.min(1.4, (p[0] - r.left) / Math.max(1, r.right - r.left))),
        Math.max(-0.4, Math.min(1.4, (p[1] - r.top) / Math.max(1, r.bottom - r.top)))
    ];
    const width = body.clientWidth;
    let eps = 0.3;
    let simple = smooth;
    while (simple.length > 380) { eps *= 1.5; simple = simplifyPath(smooth, eps); }
    const shape = {
        a: frac(first, ra), b: frac(last, rb), w: width, dy: last[1] - first[1],
        p: simple.map(([px, py]) => [px / width, py - first[1]])
    };
    const temp = { id: `tmp${Date.now()}`, user_id: state.user.id, from_id: ink.from.id, to_id: to.id, shape };
    state.arrows.push(temp);
    cancelInk();
    navigator.vibrate?.(10);
    scheduleArrows();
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
function distToPolyline(p, pts) {
    let best = Infinity;
    for (let k = 1; k < pts.length; k++) {
        const a = pts[k - 1];
        const b = pts[k];
        const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 || 1;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / l2));
        best = Math.min(best, dist(p, lerpPt(a, b, t)));
    }
    return best;
}

/** Une de mes flèches passe-t-elle sous ce point (contenu de la conversation) ? */
function myArrowNear(p) {
    let best = null;
    arrowsUi.shapes.forEach(sh => {
        const d = distToPolyline(p, sh.pts);
        if (d < 16 && (!best || d < best.d)) best = { id: sh.id, d };
    });
    return best?.id ?? null;
}

function showArrowErase(id, x, y) {
    hideArrowErase();
    const body = $('#chatBody');
    arrowsUi.sel = id;
    const [cx, cy] = contentPoint(body, x, y);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'arrow-erase';
    btn.innerHTML = `${icon('trash', 'ic-sm')}<span>Effacer</span>`;
    btn.style.left = `${Math.max(60, Math.min(body.clientWidth - 60, cx))}px`;
    btn.style.top = `${Math.max(body.scrollTop + 56, Math.min(body.scrollTop + body.clientHeight - 8, cy))}px`;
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

/* ---------- Appui long → soulever → glisser ---------- */
function liftRow(row, on) {
    row?.classList.toggle('lifted', on);
}

function endHold() {
    const h = arrowsUi.hold;
    if (!h) return;
    clearTimeout(h.timer);
    liftRow(h.target.row, false);
    arrowsUi.hold = null;
}

/** Première fois : comment relier deux messages */
function arrowTipOnce() {
    try {
        if (localStorage.getItem('cosy-arrow-tip')) return;
        localStorage.setItem('cosy-arrow-tip', '1');
    } catch (e) { return; }
    setTimeout(() => toast('Astuce : maintenez un message, puis glissez jusqu\'à un autre pour les relier', 'hint'), 1200);
}

(function bindArrows() {
    const body = $('#chatBody');
    if (!body) return;
    const blocked = (t) => t.closest('a, button, .rx-row, .arrow-erase');

    // --- Téléphone : maintenir, puis glisser ---
    body.addEventListener('touchstart', (e) => {
        endHold();
        if (e.touches.length > 1 || arrowsUi.ink || blocked(e.target)) return;
        const t = e.touches[0];
        const target = arrowTargetAt(t.clientX, t.clientY);
        if (!target) return;
        const hold = { target, x: t.clientX, y: t.clientY, armed: false };
        hold.timer = setTimeout(() => {
            hold.armed = true;
            liftRow(target.row, true);
            window.getSelection()?.removeAllRanges();
            navigator.vibrate?.(12);
        }, ARROW_HOLD);
        arrowsUi.hold = hold;
    }, { passive: true });

    body.addEventListener('touchmove', (e) => {
        const h = arrowsUi.hold;
        const t = e.touches[0];
        if (arrowsUi.ink) {
            if (e.cancelable) e.preventDefault();
            moveInk(t.clientX, t.clientY);
            return;
        }
        if (!h) return;
        const moved = Math.hypot(t.clientX - h.x, t.clientY - h.y);
        if (!h.armed) {
            if (moved > 8) endHold(); // glissé rapide : on fait défiler
            return;
        }
        if (e.cancelable) e.preventDefault(); // soulevé : plus de défilement
        if (moved > 6) {
            const from = h.target;
            liftRow(from.row, false);
            clearTimeout(h.timer);
            arrowsUi.hold = null;
            startInk(from, h.x, h.y);
            moveInk(t.clientX, t.clientY);
        }
    }, { passive: false });

    body.addEventListener('touchend', (e) => {
        const t = e.changedTouches[0];
        if (arrowsUi.ink) {
            if (e.cancelable) e.preventDefault();
            finishInk(t.clientX, t.clientY);
            return;
        }
        const h = arrowsUi.hold;
        if (h?.armed) {
            // Maintenu sans glisser : les actions du message
            if (e.cancelable) e.preventDefault(); // pas de clic fantôme
            endHold();
            openMessageActions(String(h.target.id));
            return;
        }
        endHold();
    }, { passive: false });

    body.addEventListener('touchcancel', () => { endHold(); cancelInk(true); }, { passive: true });

    // --- Souris : cliquer sur un message et glisser ---
    let mouse = null;
    body.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0 || arrowsUi.ink || blocked(e.target)) return;
        const target = arrowTargetAt(e.clientX, e.clientY);
        if (!target) return;
        e.preventDefault(); // pas de sélection de texte en glissant
        mouse = { target, x: e.clientX, y: e.clientY, id: e.pointerId };
    });
    body.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse') return;
        if (arrowsUi.ink) { moveInk(e.clientX, e.clientY, e.getCoalescedEvents?.()); return; }
        if (!mouse || Math.hypot(e.clientX - mouse.x, e.clientY - mouse.y) < 6) return;
        try { body.setPointerCapture(mouse.id); } catch (err) { /* ignore */ }
        startInk(mouse.target, mouse.x, mouse.y);
        moveInk(e.clientX, e.clientY);
        mouse = null;
    });
    body.addEventListener('pointerup', (e) => {
        if (e.pointerType !== 'mouse') return;
        mouse = null;
        if (arrowsUi.ink) finishInk(e.clientX, e.clientY);
    });

    // --- Toucher une de ses flèches (dans un espace libre) : l'effacer ---
    body.addEventListener('click', (e) => {
        if (e.target.closest('.arrow-erase')) return;
        if (e.target.closest('.msg-main, .chat-system-in, .qotd-chat, a, button')) { hideArrowErase(); return; }
        const id = myArrowNear(contentPoint(body, e.clientX, e.clientY));
        if (id !== null) showArrowErase(id, e.clientX, e.clientY);
        else hideArrowErase();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && (arrowsUi.ink || arrowsUi.sel !== null)) { e.stopPropagation(); cancelInk(true); hideArrowErase(); }
    }, true);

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
