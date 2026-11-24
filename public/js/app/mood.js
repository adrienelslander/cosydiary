/* ============================================================
   Humeur du moment
   Le bouton à gauche du champ de message ouvre le choix de
   l'humeur. Chaque changement s'affiche dans la conversation
   (message « système »), et l'humeur de votre moitié apparaît
   à côté de son nom. Les humeurs restent enregistrées pour des
   statistiques plus tard.
   ============================================================ */

const MOODS = [
    { id: 'joy', label: 'Joie', p3: 'est de bonne humeur', p2: 'êtes de bonne humeur' },
    { id: 'love', label: 'Amour', p3: 'est d\'humeur câline', p2: 'êtes d\'humeur câline' },
    { id: 'calm', label: 'Zen', p3: 'est zen', p2: 'êtes zen' },
    { id: 'tired', label: 'Fatigue', p3: 'est à plat', p2: 'êtes à plat' },
    { id: 'stress', label: 'Stress', p3: 'est sous pression', p2: 'êtes sous pression' },
    { id: 'sad', label: 'Tristesse', p3: 'a un coup de blues', p2: 'avez un coup de blues' },
    { id: 'annoyed', label: 'À cran', p3: 'est à cran', p2: 'êtes à cran' },
    { id: 'sick', label: 'Malade', p3: 'ne se sent pas bien', p2: 'ne vous sentez pas bien' }
];
/** Au-delà, l'humeur n'est plus « du moment » : elle n'est plus affichée */
const MOOD_FRESH_MS = 24 * 3600 * 1000;

const moodDef = (id) => MOODS.find(m => m.id === id);
const moodFace = (id, cls = '') => `<svg class="rx ${cls}" aria-hidden="true"><use href="#m-${esc(id)}"/></svg>`;

/** Phrase du message système : « Hannah est zen », « Vous êtes zen » */
function moodSentence(id, mine, name) {
    const d = moodDef(id);
    if (!d) return mine ? 'Vous avez changé d\'humeur' : `${name} a changé d'humeur`;
    return mine ? `Vous ${d.p2}` : `${name} ${d.p3}`;
}

/** Humeur actuelle (récente) d'une personne, ou null */
function currentMood(userId) {
    const m = (state.moods || []).find(x => x.userId === userId);
    if (!m || !moodDef(m.mood) || Date.now() - new Date(m.at).getTime() > MOOD_FRESH_MS) return null;
    return m;
}

async function loadMoods() {
    try {
        state.moods = (await api('/api/chat/moods')).moods;
    } catch (e) { /* l'humeur reste celle déjà connue */ }
    renderMoodUi();
}

/** Une humeur reçue dans la conversation (message système) met à jour l'humeur du moment */
function noteMoodMessage(m) {
    if (m.kind !== 'mood' || !moodDef(m.content)) return;
    state.moods = (state.moods || []).filter(x => x.userId !== m.sender_id);
    state.moods.push({ userId: m.sender_id, mood: m.content, at: m.created_at || new Date().toISOString() });
    renderMoodUi();
}

function renderMoodUi() {
    if (!state.user) return;
    // Mon bouton : mon humeur actuelle, ou un visage au trait
    const btn = $('#chatMood');
    if (btn) {
        const mine = currentMood(state.user.id);
        btn.innerHTML = mine ? moodFace(mine.mood) : icon('mood');
        btn.classList.toggle('is-set', !!mine);
        const label = mine ? `Mon humeur : ${moodDef(mine.mood).label}. Changer d'humeur` : 'Indiquer mon humeur du moment';
        btn.setAttribute('aria-label', label);
        btn.title = label;
    }
    // Humeur de votre moitié, à côté de son nom
    const pill = $('#chatMoodPill');
    if (pill) {
        const theirs = state.user.partner ? currentMood(state.user.partner.id) : null;
        pill.classList.toggle('hidden', !theirs);
        if (theirs) {
            const d = moodDef(theirs.mood);
            pill.innerHTML = `${moodFace(d.id)}<span>${esc(d.label)}</span>`;
            pill.title = `Humeur ${relativeSince(theirs.at)}`;
            pill.setAttribute('aria-label', `Humeur de ${partnerName()} : ${d.label}`);
        }
    }
}

/** « depuis 2 h », « depuis 5 min » */
function relativeSince(at) {
    const min = Math.max(1, Math.round((Date.now() - new Date(at).getTime()) / 60000));
    if (min < 60) return `depuis ${min} min`;
    return `depuis ${Math.round(min / 60)} h`;
}

function openMoodSheet() {
    const mine = currentMood(state.user.id);
    $('#moodSub').textContent = `${partnerName()} la verra dans vos messages.`;
    $('#moodGrid').innerHTML = MOODS.map(d => `
        <button type="button" class="mood-choice ${mine?.mood === d.id ? 'active' : ''}" data-mood="${d.id}" aria-pressed="${mine?.mood === d.id}">
            ${moodFace(d.id)}<span>${esc(d.label)}</span>
        </button>`).join('');
    openModal('moodSheet');
    setTimeout(() => $('#moodGrid .mood-choice.active, #moodGrid .mood-choice')?.focus({ preventScroll: true }), 60);
}

async function setMood(id) {
    closeModal('moodSheet');
    const mine = currentMood(state.user.id);
    if (mine?.mood === id) return;
    // Affichage immédiat ; le message système arrive par le serveur
    const previous = state.moods;
    state.moods = [...(state.moods || []).filter(x => x.userId !== state.user.id), { userId: state.user.id, mood: id, at: new Date().toISOString() }];
    renderMoodUi();
    navigator.vibrate?.(10);
    try {
        const res = await api('/api/chat/mood', { method: 'POST', body: { mood: id } });
        if (res.moods) state.moods = res.moods;
        if (res.merged) {
            const m = state.messages.find(x => x.id === res.id);
            if (m) { m.content = id; renderMessages(); }
        } else if (res.id) {
            pushMessage(res);
        }
        renderMoodUi();
    } catch (err) {
        state.moods = previous;
        renderMoodUi();
        toast(err.message, 'error');
    }
}

/** Ligne « système » d'un changement d'humeur dans la conversation */
function moodRowHtml(m, time) {
    const mine = m.sender_id === state.user.id;
    const text = moodSentence(m.content, mine, mine ? 'Vous' : (m.sender_name || partnerName()));
    return `<div class="chat-system mood-row ${m.pending ? 'pending' : ''}" data-msg="${m.id}">
        <div class="chat-system-in">${moodFace(m.content, 'mood-face')}<span>${esc(text)}</span><time>${time}</time></div>
        ${reactionRowHtml(m)}
    </div>`;
}

document.addEventListener('click', (e) => {
    if (e.target.closest('#chatMood')) { openMoodSheet(); return; }
    const c = e.target.closest('#moodGrid [data-mood]');
    if (c) setMood(c.dataset.mood);
});
