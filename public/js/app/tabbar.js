/* ============================================================
   Barre du bas « liquide »
   Une goutte rouge marque l'onglet actif et glisse d'un onglet à
   l'autre en s'étirant. On peut faire glisser le doigt le long de
   la barre : la goutte suit, et l'onglet change au relâchement
   (revenir sur l'onglet courant n'ouvre rien).
   ============================================================ */

const tabbar = {
    el: null, blob: null, x: 0, drag: null, suppressClick: 0, frame: 0
};

function tabbarTabs() {
    return $$('.tabbar .tab');
}

/** Position (centre) de chaque onglet, relative à la barre */
function tabCenters() {
    const bar = tabbar.el.getBoundingClientRect();
    return tabbarTabs().map(t => {
        const r = t.getBoundingClientRect();
        return { tab: t, x: r.left - bar.left + r.width / 2, w: r.width };
    });
}

function nearestTab(x) {
    let best = null;
    for (const c of tabCenters()) if (!best || Math.abs(c.x - x) < Math.abs(best.x - x)) best = c;
    return best;
}

function setBlob(x, { stretch = 1, squash = 1 } = {}) {
    tabbar.x = x;
    tabbar.blob.style.transform = `translateX(${x - 25}px) scale(${stretch}, ${squash})`;
}

/** Placer la goutte sous l'onglet actif (avec un petit élan liquide si elle se déplace) */
function placeTabBlob(animate = true) {
    if (!tabbar.el || tabbar.drag) return;
    const active = tabCenters().find(c => c.tab.classList.contains('active'));
    tabbar.blob.classList.toggle('hidden', !active);
    if (!active) return;
    const from = tabbar.x;
    const to = active.x;
    tabbarTabs().forEach(t => t.classList.remove('hot'));
    if (!animate || !from || Math.abs(to - from) < 2 || matchMedia('(prefers-reduced-motion: reduce)').matches || !tabbar.blob.animate) {
        setBlob(to);
        return;
    }
    const mid = (from + to) / 2;
    const stretch = Math.min(1.6, 1 + Math.abs(to - from) / 160);
    tabbar.blob.animate([
        { transform: `translateX(${from - 25}px) scale(1, 1)` },
        { transform: `translateX(${mid - 25}px) scale(${stretch}, ${2 - Math.min(stretch, 1.25)})`, offset: 0.45 },
        { transform: `translateX(${to - 25 + Math.sign(to - from) * 3}px) scale(.94, 1.06)`, offset: 0.78 },
        { transform: `translateX(${to - 25}px) scale(1, 1)` }
    ], { duration: 460, easing: 'cubic-bezier(.3, .7, .3, 1)' });
    setBlob(to);
}

function startTabDrag(e) {
    if (e.button > 0) return;
    const bar = tabbar.el.getBoundingClientRect();
    tabbar.drag = { id: e.pointerId, x0: e.clientX, moved: false, lastX: e.clientX - bar.left, lastT: performance.now(), v: 0, hot: null };
    tabbar.blob.classList.add('pressed');
}

function moveTabDrag(e) {
    const d = tabbar.drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.moved && Math.abs(e.clientX - d.x0) < 8) return;
    if (!d.moved) {
        d.moved = true;
        tabbar.el.classList.add('dragging');
        try { tabbar.el.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
    const bar = tabbar.el.getBoundingClientRect();
    const centers = tabCenters();
    const x = Math.max(centers[0].x, Math.min(centers[centers.length - 1].x, e.clientX - bar.left));
    const now = performance.now();
    d.v = (x - d.lastX) / Math.max(1, now - d.lastT);
    d.lastX = x; d.lastT = now;
    // La goutte s'étire dans le sens du mouvement, comme un liquide
    const stretch = 1 + Math.min(0.45, Math.abs(d.v) * 0.35);
    if (!tabbar.frame) {
        tabbar.frame = requestAnimationFrame(() => {
            tabbar.frame = 0;
            setBlob(x, { stretch, squash: 2 - Math.min(stretch, 1.2) });
        });
    }
    const near = nearestTab(x).tab;
    if (near !== d.hot) {
        d.hot = near;
        tabbarTabs().forEach(t => t.classList.toggle('hot', t === near));
        navigator.vibrate?.(6);
    }
}

function endTabDrag(e) {
    const d = tabbar.drag;
    if (!d || (e.pointerId !== undefined && e.pointerId !== d.id)) return;
    tabbar.drag = null;
    tabbar.blob.classList.remove('pressed');
    tabbar.el.classList.remove('dragging');
    if (!d.moved) return; // simple toucher : le lien fait le reste
    tabbar.suppressClick = Date.now();
    const target = nearestTab(tabbar.x).tab;
    if (e.type === 'pointercancel' || target.classList.contains('active')) {
        placeTabBlob(true);
        return;
    }
    navigate(target.dataset.nav);
}

function initTabbar() {
    tabbar.el = $('.tabbar');
    if (!tabbar.el) return;
    tabbar.blob = document.createElement('span');
    tabbar.blob.className = 'tab-blob';
    tabbar.blob.setAttribute('aria-hidden', 'true');
    tabbar.el.prepend(tabbar.blob);
    tabbar.el.addEventListener('pointerdown', startTabDrag);
    tabbar.el.addEventListener('pointermove', moveTabDrag);
    tabbar.el.addEventListener('pointerup', endTabDrag);
    tabbar.el.addEventListener('pointercancel', endTabDrag);
    // Après un glissé, le « clic » de fin ne doit pas ouvrir un autre onglet
    tabbar.el.addEventListener('click', (e) => {
        if (Date.now() - tabbar.suppressClick < 400) { e.preventDefault(); e.stopPropagation(); }
    }, true);
    window.addEventListener('resize', () => placeTabBlob(false));
    requestAnimationFrame(() => placeTabBlob(false));
}

initTabbar();
