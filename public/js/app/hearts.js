/* ============================================================
   Combo de cœurs
   Appuyer plusieurs fois sur le bouton cœur n'empile pas des
   dizaines de messages : le dernier cœur envoyé garde sa taille
   et son compteur grimpe (×2, ×3…), avec battement, gerbes de
   petits cœurs, jauge de combo et pluie de cœurs aux paliers.
   Votre moitié voit le combo en direct.
   ============================================================ */

const COMBO_IDLE_MS = 3 * 60 * 1000;      // au-delà, un nouveau cœur repart de 1
const COMBO_MAX = 9999;
const COMBO_TIERS = [
    [100, 'Légendaire !', 't5'],
    [50, 'Coup de foudre !', 't5'],
    [25, 'Avalanche d\'amour !', 't4'],
    [10, 'Super combo !', 't3'],
    [5, 'Combo !', 't2'],
    [2, 'Encore !', 't1']
];
const COMBO_STEPS = [5, 10, 25, 50, 100, 200, 300, 500, 1000, 2000, 5000, COMBO_MAX];
const FX_COLORS = ['#E0283A', '#FF4D6D', '#FF7A9A', '#FF9EB5', '#F5A524', '#FF5C8A'];

const heartTier = (n) => (COMBO_TIERS.find(([min]) => n >= min) || [0, '', 't1']);
const lessMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const rand = (a, b) => a + Math.random() * (b - a);

/** Contenu de la bulle d'un message « cœur » */
function heartBubbleHtml(m) {
    const n = m.hearts || 1;
    return `<span class="heart-combo ${heartTier(n)[2]}" data-hearts="${n}" role="img" aria-label="${n > 1 ? `${n} cœurs` : 'Cœur'}">` +
        `${icon('heart-fill', 'heart-main')}<span class="heart-count${n > 1 ? '' : ' hidden'}" aria-hidden="true">×<b>${n}</b></span></span>`;
}

/** Le dernier message est-il mon cœur, encore « chaud » ? On enchaîne dessus. */
function comboTarget() {
    const last = state.messages[state.messages.length - 1];
    if (!last || last.sender_id !== state.user.id || !isHeartMessage(last.content)) return null;
    const lastTouch = last.lastHeartAt || new Date(last.created_at).getTime();
    return (last.pending || Date.now() - lastTouch < COMBO_IDLE_MS) ? last : null;
}

/** Un appui de plus sur le bouton cœur */
function addHeart(m) {
    if ((m.hearts || 1) >= COMBO_MAX) return;
    m.hearts = (m.hearts || 1) + 1;
    m.queued = (m.queued || 0) + 1;
    m.lastHeartAt = Date.now();
    navigator.vibrate?.(8);
    playHeart(m, 1, true);
    clearTimeout(m.flushTimer);
    m.flushTimer = setTimeout(() => flushHearts(m), 350);
}

/** Envoi groupé des appuis au serveur (une requête pour plusieurs appuis rapides) */
async function flushHearts(m) {
    if (m.pending || !m.queued || m.flushing) return;
    const add = Math.min(50, m.queued);
    m.queued -= add;
    m.flushing = true;
    try {
        const res = await api(`/api/chat/messages/${m.id}/hearts`, { method: 'POST', body: { add } });
        m.hearts = Math.max(m.hearts || 1, res.hearts + (m.queued || 0));
    } catch (e) { /* combo interrompu : le compteur local reste affiché */ }
    m.flushing = false;
    if (m.queued) flushHearts(m);
}

/** Le message « cœur » vient d'être confirmé par le serveur : envoyer les appuis en attente */
function heartConfirmed(m) {
    if (m.queued) { m.hearts = 1 + m.queued; flushHearts(m); }
}

/** Mise à jour reçue (votre moitié, ou un autre de vos appareils) */
function receiveHearts({ id, hearts, add }) {
    const m = state.messages.find(x => x.id === id);
    if (!m) return;
    const before = m.hearts || 1;
    m.hearts = Math.max(hearts + (m.queued || 0), before);
    m.lastHeartAt = Date.now();
    if (m.hearts > before) playHeart(m, Math.min(add || m.hearts - before, m.hearts - before), m.sender_id === state.user.id);
}

/* ---------- Animations ---------- */

function restartAnim(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth; // relance l'animation CSS
    el.classList.add(cls);
}

function playHeart(m, add, mine) {
    if (state.page !== 'chat') return;
    const n = m.hearts || 1;
    const el = $(`.msg[data-msg="${m.id}"] .heart-combo`);
    if (!el) return;
    const [, , tier] = heartTier(n);
    el.className = `heart-combo ${tier}`;
    el.dataset.hearts = n;
    el.setAttribute('aria-label', `${n} cœurs`);
    const count = el.querySelector('.heart-count');
    count.classList.remove('hidden');
    count.querySelector('b').textContent = n;
    restartAnim(el, 'beat');
    restartAnim(count, 'bump');

    const crossed = COMBO_STEPS.find(s => n - add < s && n >= s);
    showComboMeter(n, mine, !!crossed);
    if (lessMotion() || document.visibilityState !== 'visible') return;
    heartBurst(el, Math.min(4 + Math.floor(Math.log2(n)), 12));
    floatPlus(el, add);
    if (crossed) heartRain(crossed);
}

function fxLayer() {
    let layer = document.getElementById('fxLayer');
    if (!layer) {
        layer = document.createElement('div');
        layer.id = 'fxLayer';
        layer.setAttribute('aria-hidden', 'true');
        document.body.appendChild(layer);
    }
    return layer;
}

function spawn(cls, vars, html) {
    const node = document.createElement('span');
    node.className = cls;
    for (const [k, v] of Object.entries(vars)) node.style.setProperty(k, v);
    node.innerHTML = html;
    node.addEventListener('animationend', () => node.remove(), { once: true });
    fxLayer().appendChild(node);
    setTimeout(() => node.remove(), 4000); // filet de sécurité
}

const fxHeart = () => '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.2l7.8-7.7 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg>';

/** Gerbe de petits cœurs qui jaillissent de la bulle */
function heartBurst(el, count) {
    const r = (el.querySelector('.heart-main') || el).getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    for (let i = 0; i < count; i++) {
        const angle = rand(-Math.PI * 0.95, -Math.PI * 0.05); // vers le haut, en éventail
        const dist = rand(45, 120);
        spawn('fx-heart', {
            '--x': `${x}px`, '--y': `${y}px`,
            '--dx': `${Math.cos(angle) * dist}px`, '--dy': `${Math.sin(angle) * dist}px`,
            '--rot': `${rand(-50, 50)}deg`, '--s': `${rand(10, 20)}px`,
            '--d': `${rand(550, 950)}ms`, '--c': FX_COLORS[i % FX_COLORS.length]
        }, fxHeart());
    }
}

/** « +1 » qui s'envole */
function floatPlus(el, add) {
    const r = el.getBoundingClientRect();
    spawn('fx-plus', { '--x': `${r.left + r.width / 2 + rand(-14, 14)}px`, '--y': `${r.top}px` }, `+${add}`);
}

/** Palier franchi : pluie de cœurs sur tout l'écran */
function heartRain(step) {
    const count = Math.min(14 + Math.round(Math.log2(step) * 4), 46);
    for (let i = 0; i < count; i++) {
        spawn('fx-rain', {
            '--x': `${rand(0, 100)}vw`, '--s': `${rand(14, 34)}px`,
            '--d': `${rand(1400, 2400)}ms`, '--delay': `${rand(0, 500)}ms`,
            '--sway': `${rand(-60, 60)}px`, '--rot': `${rand(-90, 90)}deg`,
            '--c': FX_COLORS[Math.floor(rand(0, FX_COLORS.length))]
        }, fxHeart());
    }
}

/** Jauge de combo au-dessus de la zone de saisie */
let meterTimer = null;
function showComboMeter(n, mine, milestone) {
    const box = $('#chatBox');
    if (!box) return;
    let meter = $('#comboMeter');
    if (!meter) {
        meter = document.createElement('div');
        meter.id = 'comboMeter';
        meter.className = 'combo-meter hidden';
        meter.setAttribute('aria-hidden', 'true');
        meter.innerHTML = `<span class="cm-heart">${icon('heart-fill')}</span><span class="cm-n"></span><span class="cm-side"><span class="cm-label"></span><span class="cm-bar"><i></i></span></span>`;
        box.appendChild(meter);
    }
    const [, label, tier] = heartTier(n);
    const next = COMBO_STEPS.find(s => s > n) || COMBO_MAX;
    const prev = [...COMBO_STEPS].reverse().find(s => s <= n) || 1;
    const who = mine ? '' : `${state.user.partner?.username || 'Votre moitié'} · `;
    meter.className = `combo-meter ${tier}`;
    meter.querySelector('.cm-n').textContent = `×${n}`;
    meter.querySelector('.cm-label').textContent = who + label;
    meter.querySelector('.cm-bar i').style.width = `${Math.round(((n - prev) / Math.max(1, next - prev)) * 100)}%`;
    restartAnim(meter, milestone ? 'milestone' : 'tick');
    clearTimeout(meterTimer);
    meterTimer = setTimeout(() => {
        meter.classList.add('leaving');
        setTimeout(() => meter.classList.add('hidden'), 300);
    }, 1800);
}

/** Toucher un cœur déjà envoyé : petite gerbe pour le plaisir */
document.addEventListener('click', (e) => {
    const el = e.target.closest('#chatBody .heart-combo');
    if (!el || lessMotion()) return;
    restartAnim(el, 'beat');
    heartBurst(el, Math.min(6 + Math.floor(Math.log2(Number(el.dataset.hearts) || 1)), 14));
});
