/* ============================================================
   Réactions — messages, souvenirs et photos
   Une réaction par personne (on peut la changer ou la retirer).
   Messages : double-tap = cœur ; on continue de taper pour un
   combo animé (le compteur du cœur grimpe, comme avant avec le
   bouton cœur). Photos : double-tap sur l'image = cœur.
   ============================================================ */

const REACTION_DEFS = [
    { id: 'heart', label: 'Cœur' },
    { id: 'haha', label: 'Rire' },
    { id: 'wow', label: 'Waouh' },
    { id: 'sad', label: 'Triste' },
    { id: 'thumb', label: 'Bravo' },
    { id: 'fire', label: 'Flamme' }
];
const RX_COMBO_MS = 1600;   // fenêtre pendant laquelle chaque tap ajoute un cœur
const RX_MAX = 9999;

const rxDef = (id) => REACTION_DEFS.find(r => r.id === id);
const rxIcon = (id, cls = '') => `<svg class="rx ${cls}" aria-hidden="true"><use href="#r-${esc(id)}"/></svg>`;

/** Regroupe les réactions : une pastille par réaction (cœurs : total du combo ; sinon nombre de personnes) */
function rxSummary(reactions = []) {
    const me = state.user?.id;
    const groups = [];
    for (const r of reactions) {
        if (!rxDef(r.reaction)) continue;
        let g = groups.find(x => x.id === r.reaction);
        if (!g) { g = { id: r.reaction, n: 0, people: 0, mine: false, names: [] }; groups.push(g); }
        g.n += r.reaction === 'heart' ? (r.count || 1) : 1;
        g.people++;
        if (r.userId === me) g.mine = true;
        g.names.push(r.userId === me ? 'vous' : partnerName());
    }
    return groups;
}

function rxChipsHtml(type, id, reactions) {
    return rxSummary(reactions).map(g => {
        const label = `${rxDef(g.id).label}${g.n > 1 ? ` ×${g.n}` : ''} (${g.names.join(' et ')})${g.mine ? ', touchez pour retirer' : ''}`;
        return `<button type="button" class="rx-chip ${g.mine ? 'mine' : ''}" data-action="rx-toggle" data-type="${type}" data-id="${id}" data-rx="${g.id}" aria-pressed="${g.mine}" aria-label="${esc(label)}" title="${esc(label)}">${rxIcon(g.id)}${g.n > 1 ? `<b>${g.n}</b>` : ''}</button>`;
    }).join('');
}

/** Pastilles sous une bulle de message */
function reactionRowHtml(m) {
    if (m.pending) return '';
    return `<div class="rx-row" data-rx-for="message:${m.id}">${rxChipsHtml('message', m.id, m.reactions)}</div>`;
}

/** Barre discrète (visionneuse, souvenir) : pastilles + bouton « Réagir » */
function reactBarHtml(type, id, reactions) {
    const mine = (reactions || []).find(r => r.userId === state.user?.id);
    return `${rxChipsHtml(type, id, reactions)}<button type="button" class="rx-add" data-action="rx-pick" data-type="${type}" data-id="${id}" aria-label="${mine ? 'Changer ma réaction' : 'Réagir'}" title="${mine ? 'Changer ma réaction' : 'Réagir'}">${icon('react')}</button>`;
}

/* ---------- Données ---------- */

/** Tous les exemplaires de l'élément en mémoire (listes, visionneuse) */
function rxTargets(type, id) {
    const lists = type === 'message' ? [state.messages]
        : type === 'activity' ? [state.activities]
            : [state.photos, state.lightbox?.list, state.lightbox?.album];
    const found = new Set();
    lists.forEach(l => (l || []).forEach(x => { if (String(x.id) === String(id)) found.add(x); }));
    return [...found];
}

function rxGet(type, id) {
    return rxTargets(type, id)[0]?.reactions || [];
}

/** Applique une liste de réactions et met à jour ce qui est affiché */
function applyReactions(type, id, reactions) {
    rxTargets(type, id).forEach(x => { x.reactions = reactions; });
    if (type === 'message') {
        const row = $(`[data-rx-for="message:${id}"]`);
        if (row) row.innerHTML = rxChipsHtml('message', id, reactions);
    } else if (type === 'activity') {
        if ($('#activityView.open') && $('#activityView').dataset.id === String(id)) $('#avReact').innerHTML = reactBarHtml('activity', id, reactions);
    } else if (type === 'photo') {
        const p = state.lightbox?.list?.[state.lightbox.index];
        if ($('#lightbox.open') && p && String(p.id) === String(id)) $('#lbReact').innerHTML = reactBarHtml('photo', id, reactions);
    }
}

/** Choisir une réaction (ou la retirer si c'est déjà la mienne) */
async function toggleReaction(type, id, rx) {
    const me = state.user.id;
    const before = rxGet(type, id);
    const mine = before.find(r => r.userId === me);
    const next = mine?.reaction === rx ? null : rx;
    const after = before.filter(r => r.userId !== me);
    if (next) after.push({ userId: me, reaction: next, count: 1 });
    applyReactions(type, id, after);
    if (next) {
        navigator.vibrate?.(8);
        popChip(type, id, next);
    }
    try {
        const res = await api(`/api/reactions/${type}/${id}`, { method: 'PUT', body: { reaction: next } });
        applyReactions(type, id, res.reactions);
    } catch (err) {
        applyReactions(type, id, before);
        toast(err.message, 'error');
    }
    return next;
}

/** Petit rebond de la pastille qui vient d'être choisie */
function popChip(type, id, rx) {
    requestAnimationFrame(() => {
        const chip = rxChipEl(type, id, rx);
        if (chip) restartAnim(chip, 'pop');
    });
}

function rxChipEl(type, id, rx) {
    const scope = type === 'message' ? $(`[data-rx-for="message:${id}"]`) : type === 'activity' ? $('#avReact') : $('#lbReact');
    return scope?.querySelector(`.rx-chip[data-rx="${rx}"]`) || null;
}

/* ---------- Cœurs en combo ---------- */
const rxCombo = { key: null, until: 0 };
const rxQueue = new Map(); // "type:id" → { queued, timer, flushing }

/** Double-tap (ou tap pendant un combo) : un cœur de plus */
function heartTap(type, id) {
    const me = state.user.id;
    const key = `${type}:${id}`;
    const list = rxGet(type, id);
    const mine = list.find(r => r.userId === me);
    rxCombo.key = key;
    rxCombo.until = Date.now() + RX_COMBO_MS;
    if (mine?.reaction !== 'heart') {
        toggleReaction(type, id, 'heart');
        requestAnimationFrame(() => playRxHearts(type, id, 1, true));
        return;
    }
    if ((mine.count || 1) >= RX_MAX) return;
    const updated = list.map(r => (r.userId === me ? { ...r, count: (r.count || 1) + 1 } : r));
    applyReactions(type, id, updated);
    navigator.vibrate?.(8);
    playRxHearts(type, id, 1, true);
    const q = rxQueue.get(key) || { queued: 0 };
    q.queued++;
    clearTimeout(q.timer);
    q.timer = setTimeout(() => flushRxHearts(type, id), 350);
    rxQueue.set(key, q);
}

const inRxCombo = (type, id) => rxCombo.key === `${type}:${id}` && Date.now() < rxCombo.until;

async function flushRxHearts(type, id) {
    const key = `${type}:${id}`;
    const q = rxQueue.get(key);
    if (!q || !q.queued || q.flushing) return;
    const add = Math.min(50, q.queued);
    q.queued -= add;
    q.flushing = true;
    try {
        const res = await api(`/api/reactions/${type}/${id}/hearts`, { method: 'POST', body: { add } });
        // Les appuis faits pendant l'envoi restent comptés
        const me = state.user.id;
        applyReactions(type, id, res.reactions.map(r => (r.userId === me ? { ...r, count: r.count + (q.queued || 0) } : r)));
    } catch (e) { /* combo interrompu : le compteur local reste affiché */ }
    q.flushing = false;
    if (q.queued) flushRxHearts(type, id);
}

/** Animation : battement, gerbe de cœurs, « +1 », jauge (messages) et pluie aux paliers */
function playRxHearts(type, id, add, mine) {
    const chip = rxChipEl(type, id, 'heart');
    if (!chip) return;
    const n = rxSummary(rxGet(type, id)).find(g => g.id === 'heart')?.n || 1;
    restartAnim(chip, 'beat');
    if (type === 'message' && state.page === 'chat' && n > 1) {
        const crossed = COMBO_STEPS.find(s => n - add < s && n >= s);
        showComboMeter(n, mine, !!crossed);
        // La jauge ne doit pas cacher le message : en haut par défaut, en bas si le message est en haut
        const meter = $('#comboMeter');
        const body = $('#chatBody').getBoundingClientRect();
        const boxTop = $('#chatBox').getBoundingClientRect().top;
        const c = chip.getBoundingClientRect();
        meter.style.top = c.top < body.top + 130 ? `${Math.round(body.bottom - boxTop - 76)}px` : '';
        if (crossed && !lessMotion()) heartRain(crossed);
    }
    if (lessMotion() || document.visibilityState !== 'visible') return;
    heartBurst(chip, Math.min(4 + Math.floor(Math.log2(n + 1)), 12));
    if (n > 1) floatPlus(chip, add);
}

/** Grand cœur à l'endroit touché (double-tap sur une photo) */
function bigHeartAt(x, y) {
    if (lessMotion()) return;
    spawn('fx-bigheart', { '--x': `${x}px`, '--y': `${y}px` }, fxHeart());
}

/** Mise à jour reçue (votre moitié ou un autre de vos appareils) */
function receiveReaction(d) {
    const before = rxSummary(rxGet(d.type, d.id)).find(g => g.id === 'heart')?.n || 0;
    const me = state.user.id;
    const q = rxQueue.get(`${d.type}:${d.id}`);
    // Mes cœurs encore en attente d'envoi ne doivent pas disparaître
    const reactions = q?.queued ? d.reactions.map(r => (r.userId === me ? { ...r, count: r.count + q.queued } : r)) : d.reactions;
    applyReactions(d.type, d.id, reactions);
    const after = rxSummary(reactions).find(g => g.id === 'heart')?.n || 0;
    if (after > before) playRxHearts(d.type, d.id, after - before, d.by === me);
    else if (d.by !== me) {
        const theirs = reactions.find(r => r.userId === d.by);
        if (theirs) popChip(d.type, d.id, theirs.reaction);
    }
}

/* ---------- Choix d'une réaction (bulle flottante) ---------- */
let rxPickerFor = null;
function openRxPicker(anchor, type, id) {
    const picker = $('#rxPicker');
    const mine = rxGet(type, id).find(r => r.userId === state.user.id)?.reaction;
    picker.innerHTML = REACTION_DEFS.map(r =>
        `<button type="button" class="rx-choice ${mine === r.id ? 'active' : ''}" data-rx="${r.id}" aria-pressed="${mine === r.id}" aria-label="${r.label}" title="${r.label}">${rxIcon(r.id)}</button>`).join('');
    picker.hidden = false;
    rxPickerFor = { type, id, anchor };
    const a = anchor.getBoundingClientRect();
    const w = picker.offsetWidth;
    const h = picker.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, a.left + a.width / 2 - w / 2));
    const top = a.top - h - 10 > 8 ? a.top - h - 10 : a.bottom + 10;
    picker.style.left = `${left}px`;
    picker.style.top = `${top}px`;
    restartAnim(picker, 'open');
    picker.querySelector('.rx-choice')?.focus({ preventScroll: true });
}

function closeRxPicker(refocus = false) {
    const picker = $('#rxPicker');
    if (picker.hidden) return;
    picker.hidden = true;
    if (refocus && rxPickerFor?.anchor && document.contains(rxPickerFor.anchor)) rxPickerFor.anchor.focus({ preventScroll: true });
    rxPickerFor = null;
}

/** Rangée de réactions en haut de la feuille d'actions d'un message */
function sheetReactionsHtml(m) {
    const mine = (m.reactions || []).find(r => r.userId === state.user.id)?.reaction;
    return REACTION_DEFS.map(r =>
        `<button type="button" class="rx-choice ${mine === r.id ? 'active' : ''}" data-sheet-rx="${r.id}" aria-pressed="${mine === r.id}" aria-label="${r.label}" title="${r.label}">${rxIcon(r.id)}</button>`).join('');
}

document.addEventListener('click', (e) => {
    const picker = $('#rxPicker');
    const choice = e.target.closest('#rxPicker [data-rx]');
    if (choice && rxPickerFor) {
        const { type, id } = rxPickerFor;
        closeRxPicker(true);
        toggleReaction(type, id, choice.dataset.rx);
        return;
    }
    const pick = e.target.closest('[data-action="rx-pick"]');
    if (pick) {
        if (!picker.hidden && rxPickerFor?.anchor === pick) { closeRxPicker(); return; }
        openRxPicker(pick, pick.dataset.type, pick.dataset.id);
        return;
    }
    if (!picker.hidden && !e.target.closest('#rxPicker')) closeRxPicker();
    const chip = e.target.closest('[data-action="rx-toggle"]');
    if (chip) {
        e.stopPropagation();
        toggleReaction(chip.dataset.type, chip.dataset.id, chip.dataset.rx);
    }
}, true);

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#rxPicker').hidden) { e.stopPropagation(); closeRxPicker(true); }
}, true);
window.addEventListener('resize', () => closeRxPicker());
document.addEventListener('scroll', () => closeRxPicker(), { capture: true, passive: true });
