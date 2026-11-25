/* Cosy Diary — messages en temps réel */
'use strict';

// ==========================================================
// Messages
// ==========================================================
function initSocket() {
    if (!window.io || state.socket) return;
    const socket = window.io({ transports: ['websocket', 'polling'], reconnectionDelayMax: 8000 });
    state.socket = socket;

    socket.on('connect_error', (err) => {
        if (err?.message === 'unauthorized') refreshMe();
    });
    socket.on('session-revoked', () => refreshMe());
    socket.on('link-request', (d) => {
        toast(`${d.from} souhaite relier son compte au vôtre`, 'info');
        if (state.page === 'nous') loadNous();
    });
    socket.on('authenticated', (data) => {
        if (!data.success) return;
        socket.emit('visibility', document.visibilityState === 'visible');
        setPartnerOnline(!!data.isPartnerOnline);
        if (!!data.partnerId !== hasPartner()) refreshMe();
    });
    socket.on('disconnect', () => setPartnerOnline(false));
    socket.on('partner-online', () => setPartnerOnline(true));
    socket.on('partner-offline', () => setPartnerOnline(false));
    socket.on('partner-typing', () => showTyping(true));
    socket.on('partner-stop-typing', () => showTyping(false));

    socket.on('new-message', (m) => {
        pushMessage(m);
        noteMoodMessage(m);
        showTyping(false);
        if (state.page === 'chat' && document.visibilityState === 'visible') {
            api('/api/chat/mark-read', { method: 'POST' }).catch(() => {});
        } else {
            toast(m.kind === 'mood' ? moodSentence(m.content, false, m.sender_name) : `${m.sender_name} : ${messageExcerpt(m, 60)}`, 'info');
            refreshUnread();
        }
    });
    socket.on('message-sent', (m) => { pushMessage(m); noteMoodMessage(m); });
    socket.on('message-updated', ({ id, content }) => {
        const m = state.messages.find(x => x.id === id);
        if (!m) return;
        m.content = content;
        noteMoodMessage(m);
        if (state.page === 'chat') renderMessages();
    });
    socket.on('message-hearts', receiveHearts);
    socket.on('arrow-added', receiveArrow);
    socket.on('arrow-removed', ({ id }) => removeArrowLocal(id));
    socket.on('reaction', receiveReaction);
    socket.on('messages-read', () => {
        state.messages.forEach(m => { if (m.sender_id === state.user.id) m.is_read = 1; });
        if (state.page === 'chat') renderMessages();
    });
    socket.on('message-error', (d) => toast(d.error || 'Message non envoyé', 'error'));
    socket.on('partner-linked', () => { toast('Vos comptes sont maintenant liés'); refreshMe(); });
    socket.on('partner-unlinked', () => refreshMe());
    socket.on('message-deleted', ({ id }) => {
        state.messages = state.messages.filter(m => m.id !== id);
        if (state.page === 'chat') renderMessages();
    });
    // Une donnée a changé (sur un autre appareil ou chez votre moitié) → rafraîchir
    socket.on('data-changed', (d) => {
        const deps = {
            activities: ['activities', 'stats'],
            photos: ['photos', 'stats', 'activities'],
            dates: ['dates'],
            wishes: ['wishes', 'activities', 'stats'],
            films: ['films'],
            profile: [],
            trash: []
        }[d.type] || [];
        if (d.type === 'trash' || state.page === 'trash') { if (state.page === 'trash') loadTrash(); }
        deps.forEach(k => { state[k] = null; });
        if (d.type === 'profile') { refreshMe(); return; }
        if (d.type === 'question') { if (state.page === 'chat') loadQotd(); return; }
        if (d.by !== state.user?.id && d.type === 'photos' && state.page !== 'album') {
            toast(`${d.byName} a mis à jour l'album`, 'info');
        }
        refreshCurrentPage();
    });
}

const refreshCurrentPage = debounce(() => {
    // Ne pas perturber une saisie ou la visionneuse : rafraîchissement à la fermeture
    if ($('.modal-backdrop.open') || $('#lightbox.open')) { state.pendingRefresh = true; return; }
    state.pendingRefresh = false;
    if (['home', 'journal', 'album', 'envies', 'films', 'nous', 'trash'].includes(state.page)) showPage(state.page);
}, 400);

async function refreshMe() {
    try {
        saveSession(await api('/api/auth/me'));
        state.socket?.disconnect().connect();
        renderIdentity();
        showPage(state.page);
    } catch (e) { /* ignore */ }
}

function setPartnerOnline(on) {
    state.partnerOnline = on;
    for (const id of ['#chatDot', '#nousDot']) $(id)?.classList.toggle('on', on);
    renderChatStatus();
}

function renderChatStatus() {
    const st = $('#chatStatus');
    if (!st) return;
    st.classList.toggle('on', state.partnerOnline && !state.partnerTyping);
    st.classList.toggle('typing-now', !!state.partnerTyping);
    st.textContent = state.partnerTyping ? 'est en train d\'écrire…' : state.partnerOnline ? 'En ligne' : 'Hors ligne';
}

/** Application ouverte : les notifications affichées sont « vues », on les retire */
async function clearShownNotifications() {
    if (document.visibilityState !== 'visible') return;
    try {
        const reg = await navigator.serviceWorker?.getRegistration();
        (await reg?.getNotifications() || []).forEach(n => n.close());
    } catch (e) { /* non pris en charge */ }
}

async function refreshUnread() {
    await clearShownNotifications();
    try {
        const { unreadCount } = await api('/api/chat/unread');
        setUnread(state.page === 'chat' ? 0 : unreadCount);
    } catch (e) { /* ignore */ }
}

function setUnread(n) {
    $$('[data-unread]').forEach(b => {
        b.textContent = n > 99 ? '99+' : n;
        b.classList.toggle('hidden', !n);
    });
    // Pastille sur l'icône de l'application installée
    if (n) navigator.setAppBadge?.(n).catch(() => {});
    else navigator.clearAppBadge?.().catch(() => {});
    navigator.serviceWorker?.controller?.postMessage({ type: 'badge', unread: n });
}

const QUICK_MESSAGES = ['Je pense à toi', 'Tu me manques', 'Bonne nuit', 'Bonne journée', 'Je t\'aime'];
/** Message « cœur » envoyé par le bouton d'envoi quand le champ est vide (affiché comme une icône) */
const HEART_MESSAGE = '\u2665';
const isHeartMessage = (c) => ['\u2665', '\u2665\ufe0f', '\u2764\ufe0f', '\u2764', '\ud83d\udc9b'].includes(String(c).trim());
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Emoji_Component}|‍|️|\s){1,12}$/u;

async function loadChat(silent = false) {
    const linked = hasPartner();
    $('#chatNoPartner').classList.toggle('hidden', linked);
    $('#chatBox').classList.toggle('hidden', !linked);
    if (!linked) return;

    const p = state.user.partner || {};
    $('#chatName').textContent = p.username || 'Partenaire';
    setAvatar($('#chatAvatar'), p);
    $('#chatInput').placeholder = `Écrire à ${p.username || 'votre moitié'}…`;
    setPartnerOnline(state.partnerOnline);
    setUnread(0);
    loadQotd(); // question du jour (affichée dans la conversation)
    loadMoods(); // humeurs du moment
    loadArrows(); // flèches dessinées

    try {
        const unreadBefore = state.messages.length ? 0 : await api('/api/chat/unread').then(d => d.unreadCount).catch(() => 0);
        const data = await api('/api/chat/messages');
        state.messages = [...data.messages, ...queuedMessages()];
        state.hasMoreMessages = data.hasMore;
        // Repère « nouveaux messages » au-dessus du premier message non lu
        const theirs = state.messages.filter(m => m.sender_id !== state.user.id);
        state.unreadMarker = unreadBefore > 0 ? theirs[Math.max(0, theirs.length - unreadBefore)]?.id : null;
        renderMessages(true);
    } catch (e) {
        if (!silent) toast(e.message, 'error');
    }
    if (!silent && window.matchMedia('(min-width: 901px)').matches) $('#chatInput').focus();
}

let loadingOlder = false;
async function loadOlderMessages() {
    const first = state.messages[0];
    if (!first || loadingOlder || !state.hasMoreMessages) return;
    loadingOlder = true;
    const body = $('#chatBody');
    const prevHeight = body.scrollHeight;
    try {
        const data = await api(`/api/chat/messages?before=${first.id}`);
        state.messages = [...data.messages, ...state.messages];
        state.hasMoreMessages = data.hasMore;
        renderMessages();
        body.scrollTop = body.scrollHeight - prevHeight;
    } catch (e) {
        toast(e.message, 'error');
    } finally {
        loadingOlder = false;
    }
}

function pushMessage(m) {
    if (m.client_id) {
        const pending = state.messages.find(x => x.client_id === m.client_id && x.pending);
        if (pending) {
            const queued = pending.queued || 0;
            Object.assign(pending, m, { pending: false, queued });
            heartConfirmed(pending); // appuis faits pendant l'envoi du premier cœur
        }
    }
    if (!state.messages.some(x => x.id === m.id)) state.messages.push(m);
    if (state.page !== 'chat') return;
    const body = $('#chatBody');
    const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 140;
    const mine = m.sender_id === state.user.id;
    renderMessages(mine || nearBottom);
    if (!mine && !nearBottom) {
        state.missed = (state.missed || 0) + 1;
        $('#chatJump span').textContent = state.missed > 1 ? `${state.missed} nouveaux messages` : 'Nouveau message';
        $('#chatJump').classList.remove('hidden');
    }
}

function dayLabel(d) {
    const diff = daysBetween(d, today());
    if (diff === 0) return 'Aujourd\'hui';
    if (diff === 1) return 'Hier';
    if (diff < 7) return d.toLocaleDateString('fr-FR', { weekday: 'long' });
    return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: d.getFullYear() === today().getFullYear() ? undefined : 'numeric' });
}

function renderMessages(stickToBottom = false) {
    const body = $('#chatBody');
    const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 140;
    const me = state.user.id;
    const msgs = state.messages;
    const partner = state.user.partner || {};

    // Questions du jour : des cartes au fil de la conversation
    const cards = qotdTimeline(msgs);
    if (!msgs.length) {
        body.innerHTML = `<div class="chat-empty">
            <div class="chat-empty-art">${icon('mail')}</div>
            <h3>Votre conversation commence ici</h3>
            <p>Un petit mot pour ${esc(partner.username || 'votre moitié')} ?</p>
            <div class="chat-quick">${QUICK_MESSAGES.map(q => `<button type="button" class="chip" data-quick="${esc(q)}">${esc(q)}</button>`).join('')}</div>
        </div>${cards.map(c => c.html).join('')}`;
        if (stickToBottom || nearBottom) scrollChatToBottom();
        return;
    }

    let html = state.hasMoreMessages ? '<div class="chat-older"><span class="chat-older-spinner"></span>Messages plus anciens…</div>' : '';
    let lastDay = '';
    const lastMine = [...msgs].reverse().find(m => m.sender_id === me && !m.pending);
    const lastMsg = msgs[msgs.length - 1];

    const timeline = [...msgs.map(m => ({ m, t: new Date(m.created_at).getTime() })), ...cards].sort((a, b) => a.t - b.t);
    timeline.forEach((entry, i) => {
        const d = new Date(entry.t === Infinity ? Date.now() : entry.t);
        const day = d.toDateString();
        if (day !== lastDay) {
            html += `<div class="chat-day"><span>${dayLabel(d)}</span></div>`;
            lastDay = day;
        }
        if (entry.html) { html += entry.html; return; }
        const m = entry.m;
        if (state.unreadMarker && m.id === state.unreadMarker) {
            html += '<div class="chat-unread"><span>Nouveaux messages</span></div>';
        }
        const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        // Changement d'humeur : une ligne « système », au centre
        if (m.kind === 'mood') { html += moodRowHtml(m, time); return; }
        const prev = timeline[i - 1]?.m;
        const next = timeline[i + 1]?.m;
        const close = (a, b) => a && b && a.kind !== 'mood' && b.kind !== 'mood' && a.sender_id === b.sender_id &&
            Math.abs(new Date(b.created_at) - new Date(a.created_at)) < 5 * 60000 &&
            new Date(a.created_at).toDateString() === new Date(b.created_at).toDateString();
        const first = !close(prev, m);
        const last = !close(m, next);
        const mine = m.sender_id === me;
        const voice = m.kind === 'voice';
        const heart = !voice && isHeartMessage(m.content);
        const emoji = !heart && !voice && EMOJI_ONLY.test(m.content.trim());
        const long = !voice && m.content.length > 600;

        let status = '';
        if (mine && m.queued) status = `<span class="msg-status queued">${icon('clock', 'ic-xs')}En attente du réseau</span>`;
        else if (mine && m.pending) status = '<span class="msg-status">Envoi…</span>';
        else if (mine && m === lastMine && m === lastMsg) status = `<span class="msg-status ${m.is_read ? 'read' : ''}">${m.is_read ? `Vu ${icon('check', 'ic-xs')}` : 'Envoyé'}</span>`;

        const rx = !m.pending && m.reactions?.length;
        html += `<div class="msg ${mine ? 'me' : 'them'} ${first ? 'first' : ''} ${last ? 'last' : ''} ${m.pending ? 'pending' : ''} ${emoji ? 'emoji' : ''} ${heart ? 'heart' : ''} ${voice ? 'voice-msg' : ''} ${rx ? 'has-rx' : ''}" data-msg="${m.id}" style="${stickerStyle(m, mine, first, long)}">
            ${!mine ? `<span class="msg-avatar">${last ? `<span class="avatar partner avatar-xs" data-msg-avatar></span>` : ''}</span>` : ''}
            <div class="msg-main">
                <div class="bubble ${long ? 'clamp' : ''}" title="${esc(d.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }))}">${voice ? voiceBubbleHtml(m) : heart ? heartBubbleHtml(m) : linkify(esc(m.content))}</div>
                ${reactionRowHtml(m)}
                ${long ? '<button class="msg-more" data-action="expand-msg">Afficher tout le message</button>' : ''}
                ${last ? `<div class="msg-meta"><time>${time}</time>${status}</div>` : (status ? `<div class="msg-meta">${status}</div>` : '')}
            </div>
            ${!m.pending ? `<div class="msg-tools">
                <button type="button" class="msg-actions-btn" data-action="rx-pick" data-type="message" data-id="${m.id}" aria-label="Réagir" title="Réagir">${icon('react', 'ic-sm')}</button>
                <button type="button" class="msg-actions-btn" data-action="msg-actions" data-id="${m.id}" aria-label="Plus d'actions" title="Plus d'actions">${icon('more', 'ic-sm')}</button>
            </div>` : ''}
        </div>`;
    });

    if (state.partnerTyping) html += typingHtml();
    body.innerHTML = html;
    $$('[data-msg-avatar]', body).forEach(el => setAvatar(el, partner));
    if (stickToBottom || nearBottom) scrollChatToBottom();
}

const typingHtml = () => `<div class="msg them first last typing-row"><span class="msg-avatar"></span><div class="typing" aria-label="En train d'écrire"><span></span><span></span><span></span></div></div>`;

function scrollChatToBottom(smooth = false) {
    const body = $('#chatBody');
    body.scrollTo({ top: body.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    state.missed = 0;
    $('#chatJump').classList.add('hidden');
}

/** Court résumé d'un message (aperçus, notifications) */
function messageExcerpt(m, max = 90) {
    const kind = m.kind ?? m.reply_kind;
    const content = String(m.content ?? m.reply_content ?? '');
    if (kind === 'voice') return 'Message vocal';
    if (kind === 'mood') return `Humeur : ${moodDef(content)?.label || ''}`;
    if (isHeartMessage(content)) return 'Cœur';
    const t = content.replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** Flèche discrète au-dessus d'une réponse : à quel message elle répond (touchez pour y aller) */
/**
 * Chaque message est un sticker, collé un peu de biais. L'angle et le petit décalage
 * viennent du message lui-même (expéditeur + contenu) : ils ne bougent pas d'un affichage
 * à l'autre, ni entre l'envoi et la confirmation, et sont les mêmes chez vous deux.
 * Les messages à la suite se chevauchent par un coin, en zigzag.
 */
function stickerStyle(m, mine, first, long) {
    const key = `${m.sender_id}|${m.kind || 'text'}|${m.content}`;
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619) >>> 0;
    let tilt = (h % 2 ? 1 : -1) * (0.8 + ((h >>> 1) % 18) / 10); // 0,8° à 2,5°, d'un côté ou de l'autre
    if (long || m.content.length > 140) tilt *= 0.4;       // un long message penche à peine
    const zig = ((h >>> 8) % 2 ? 1 : 0.4) * (6 + ((h >>> 9) % 9));
    const nudge = first ? 0 : (mine ? -zig : zig);         // vers l'intérieur, jamais hors de l'écran
    return `--tilt:${tilt.toFixed(1)}deg;--nudge:${nudge.toFixed(0)}px`;
}

function linkify(html) {
    return html.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
}

// ---------- Actions d'un message (copier, supprimer) ----------
function openMessageActions(id) {
    const m = state.messages.find(x => String(x.id) === String(id));
    if (!m || m.pending) return;
    const mine = m.sender_id === state.user.id;
    const voice = m.kind === 'voice';
    const mood = m.kind === 'mood';
    $('#msgSheetRx').innerHTML = sheetReactionsHtml(m);
    $('#msgSheetPreview').textContent = voice ? `Message vocal (${fmtVoice(Number(m.duration) || 0)})`
        : mood ? moodSentence(m.content, mine, m.sender_name || partnerName())
            : m.content.length > 160 ? `${m.content.slice(0, 160)}…` : m.content;
    $('#msgCopy').classList.toggle('hidden', voice || mood || isHeartMessage(m.content));
    $('#msgDelete').classList.toggle('hidden', !mine);
    $('#msgSheet').dataset.id = m.id;
    openModal('msgSheet');
}

async function deleteMessage(id) {
    try {
        await api(`/api/chat/messages/${id}`, { method: 'DELETE' });
        state.messages = state.messages.filter(m => m.id !== id);
        renderMessages();
        toast('Message supprimé');
    } catch (err) { toast(err.message, 'error'); }
}

let typingTimer = null;
function showTyping(on) {
    clearTimeout(typingTimer);
    state.partnerTyping = on;
    renderChatStatus();
    const body = $('#chatBody');
    const el = $('#chatBody .typing-row');
    if (on && !el && state.page === 'chat') {
        const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 140;
        body.insertAdjacentHTML('beforeend', typingHtml());
        if (nearBottom) body.scrollTop = body.scrollHeight;
    }
    if (!on && el) el.remove();
    if (on) typingTimer = setTimeout(() => showTyping(false), 6000);
}

function updateSendButton() {
    const recording = typeof isRecording === 'function' && isRecording();
    const answering = !!state.qotdComposing;
    const empty = !$('#chatInput').value.trim() && !recording && !answering;
    const btn = $('#chatSend');
    // Le bouton d'envoi n'apparaît que lorsqu'il y a quelque chose à envoyer (le cœur a son propre bouton, à gauche)
    btn.classList.toggle('hidden', empty);
    const label = recording ? 'Envoyer le message vocal' : answering ? 'Envoyer ma réponse' : 'Envoyer';
    btn.setAttribute('aria-label', label);
    btn.title = label;
    // Micro : visible quand le champ est vide (et si l'appareil sait enregistrer)
    // (pendant l'enregistrement, il reste sous le doigt)
    $('#chatMic')?.classList.toggle('hidden', !voiceSupported() || answering || (!!$('#chatInput').value.trim() && !recording));
}

function autoGrow() {
    const input = $('#chatInput');
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 150)}px`;
}

function bindChatInput() {
    const input = $('#chatInput');
    const body = $('#chatBody');
    let typing = false;
    let stopTimer;

    input.addEventListener('input', () => {
        autoGrow();
        updateSendButton();
        if (!state.socket) return;
        if (!typing) { state.socket.emit('typing'); typing = true; }
        clearTimeout(stopTimer);
        stopTimer = setTimeout(() => { state.socket.emit('stop-typing'); typing = false; }, 1500);
    });

    // Ordinateur : Entrée envoie, Maj + Entrée va à la ligne. Téléphone : Entrée va à la ligne.
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
            e.preventDefault();
            sendMessage();
        }
    });

    // Charger l'historique en remontant ; masquer le bouton « nouveaux messages » en bas
    body.addEventListener('scroll', () => {
        if (body.scrollTop < 60) loadOlderMessages();
        if (body.scrollHeight - body.scrollTop - body.clientHeight < 60) {
            state.missed = 0;
            $('#chatJump').classList.add('hidden');
        }
    }, { passive: true });
    $('#chatJump').addEventListener('click', () => scrollChatToBottom(true));

    // Messages rapides (conversation vide)
    body.addEventListener('click', (e) => {
        const q = e.target.closest('[data-quick]');
        if (!q) return;
        input.value = q.dataset.quick;
        sendMessage();
    });

    // Appui long sur un message (téléphone) → actions
    // Tant que le doigt reste posé après l'ouverture, iOS ne doit ni sélectionner
    // le texte de la feuille qui apparaît dessous, ni « cliquer » dessus au relâchement.
    let pressTimer = null;
    let pressFired = false;
    const noSelect = (e) => e.preventDefault();
    const endPress = (e) => {
        clearTimeout(pressTimer);
        if (!pressFired) return;
        pressFired = false;
        if (e.type === 'touchend' && e.cancelable) e.preventDefault(); // pas de clic fantôme
        document.removeEventListener('selectstart', noSelect);
        window.getSelection()?.removeAllRanges();
    };
    body.addEventListener('touchstart', (e) => {
        const msg = e.target.closest('.msg[data-msg]:not(.pending):not(.typing-row), .chat-system[data-msg]:not(.pending)');
        if (!msg || isDrawingArrows() || e.target.closest('a, .rx-row')) return;
        pressTimer = setTimeout(() => {
            pressFired = true;
            document.addEventListener('selectstart', noSelect);
            window.getSelection()?.removeAllRanges();
            navigator.vibrate?.(12);
            openMessageActions(msg.dataset.msg);
        }, 450);
    }, { passive: true });
    body.addEventListener('touchmove', () => { if (!pressFired) clearTimeout(pressTimer); }, { passive: true });
    body.addEventListener('touchend', endPress, { passive: false });
    body.addEventListener('touchcancel', endPress, { passive: true });
    body.addEventListener('contextmenu', (e) => {
        const msg = e.target.closest('.msg[data-msg]:not(.pending), .chat-system[data-msg]:not(.pending)');
        if (!msg || e.target.closest('a')) return;
        if (isDrawingArrows()) { e.preventDefault(); return; }
        e.preventDefault();
        openMessageActions(msg.dataset.msg);
    });

    bindMessageGestures(body);

    $('#msgSheetRx').addEventListener('click', (e) => {
        const b = e.target.closest('[data-sheet-rx]');
        if (!b) return;
        const id = $('#msgSheet').dataset.id;
        closeModal('msgSheet');
        toggleReaction('message', id, b.dataset.sheetRx);
    });
    $('#msgCopy').addEventListener('click', async () => {
        const m = state.messages.find(x => String(x.id) === $('#msgSheet').dataset.id);
        closeModal('msgSheet');
        if (m) await copyText(m.content, 'Message copié');
    });
    $('#msgDelete').addEventListener('click', async () => {
        const id = Number($('#msgSheet').dataset.id);
        closeModal('msgSheet');
        const ok = await confirmDialog({ title: 'Supprimer ce message ?', text: 'Il disparaîtra aussi chez votre moitié.', ok: 'Supprimer' });
        if (ok) deleteMessage(id);
    });

    bindChatViewport();
    updateSendButton();
}

/**
 * Gestes sur les messages : double-tap (ou double-clic) = un cœur ;
 * on continue de taper pour un combo. Rien pendant le dessin d'une flèche.
 */
function bindMessageGestures(body) {
    const target = (e) => {
        if (isDrawingArrows() || e.target.closest('a, button, .voice, .rx-row')) return null;
        return e.target.closest('.msg[data-msg]:not(.pending):not(.typing-row), .chat-system[data-msg]:not(.pending)');
    };
    const tap = (msg) => heartTap('message', msg.dataset.msg);
    // Les clics « simulés » après un toucher sont ignorés (le toucher est déjà compté)
    let lastTouchAt = 0;
    const fromTouch = () => Date.now() - lastTouchAt < 900;

    // Ordinateur : double-clic (sans sélectionner le texte)
    body.addEventListener('mousedown', (e) => { if (e.detail > 1 && !fromTouch() && target(e)) e.preventDefault(); });
    body.addEventListener('dblclick', (e) => {
        const msg = target(e);
        if (!msg || fromTouch()) return;
        window.getSelection()?.removeAllRanges();
        tap(msg);
    });
    body.addEventListener('click', (e) => {
        const msg = target(e);
        if (msg && e.detail === 1 && !fromTouch() && inRxCombo('message', msg.dataset.msg)) tap(msg);
    });

    // Téléphone : double-tap
    let lastTap = { id: null, t: 0 };
    let touch = null;
    body.addEventListener('touchstart', (e) => {
        lastTouchAt = Date.now();
        const msg = target(e);
        if (!msg || e.touches.length > 1) { touch = null; return; }
        const t = e.touches[0];
        touch = { msg, x: t.clientX, y: t.clientY, moved: false };
    }, { passive: true });
    body.addEventListener('touchmove', (e) => {
        if (!touch) return;
        const t = e.touches[0];
        if (Math.abs(t.clientX - touch.x) > 8 || Math.abs(t.clientY - touch.y) > 8) touch.moved = true;
    }, { passive: true });
    body.addEventListener('touchend', () => {
        lastTouchAt = Date.now();
        const s = touch;
        touch = null;
        if (!s || s.moved) return;
        // Tap simple : double-tap = cœur ; pendant un combo, chaque tap ajoute un cœur
        const id = s.msg.dataset.msg;
        const now = Date.now();
        if (inRxCombo('message', id) || (lastTap.id === id && now - lastTap.t < 320)) {
            lastTap = { id: null, t: 0 };
            tap(s.msg);
        } else {
            lastTap = { id, t: now };
        }
    }, { passive: true });
    body.addEventListener('touchcancel', () => { touch = null; }, { passive: true });
}

/**
 * Téléphone : quand le clavier s'ouvre, iOS ne redimensionne pas la page, il la
 * fait glisser vers le haut (visual viewport décalé). Plutôt que de lutter contre
 * ce glissement (ce qui donnait un aller-retour saccadé), la conversation suit
 * exactement la zone visible : même hauteur, même décalage, recalculés à chaque
 * image pendant l'animation du clavier.
 */
function bindChatViewport() {
    const vv = window.visualViewport;
    const input = $('#chatInput');
    const rootStyle = document.documentElement.style;
    const body = $('#chatBody');
    // Distance au bas de la conversation, mémorisée à chaque défilement. Quand la zone
    // rétrécit (clavier qui s'ouvre), on la conserve : le dernier message reste visible
    // au lieu de passer sous le champ de saisie.
    let fromBottom = 0;
    body.addEventListener('scroll', () => {
        fromBottom = Math.max(0, body.scrollHeight - body.scrollTop - body.clientHeight);
    }, { passive: true });
    if (window.ResizeObserver) {
        new ResizeObserver(() => {
            body.scrollTop = body.scrollHeight - body.clientHeight - (fromBottom < 80 ? 0 : fromBottom);
        }).observe(body);
    }
    let frame = 0;
    const layout = () => {
        frame = 0;
        const mobile = window.matchMedia('(max-width: 900px)').matches;
        const typing = mobile && document.activeElement === input;
        const wasTyping = document.body.classList.contains('keyboard-open');
        document.body.classList.toggle('keyboard-open', typing);
        if (!vv || !mobile) return;
        rootStyle.setProperty('--vvh', `${Math.round(vv.height)}px`);
        rootStyle.setProperty('--vvt', `${Math.max(0, Math.round(vv.offsetTop))}px`);
        if (typing && !wasTyping && fromBottom < 150) scrollChatToBottom();
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(layout); };
    input.addEventListener('focus', schedule);
    input.addEventListener('blur', () => setTimeout(schedule, 30));
    vv?.addEventListener('resize', schedule);
    vv?.addEventListener('scroll', schedule);
    layout();
}

/** Envoie le texte du champ, ou un contenu imposé (le bouton cœur, sans toucher au texte en cours) */
async function sendMessage(forced) {
    const input = $('#chatInput');
    if (!forced) {
        if (isRecording()) { stopVoice(false); return; } // fin de l'enregistrement → envoi
        if (state.qotdComposing) { submitQotdFromChat(); return; } // réponse à la question du jour
    }
    const content = forced || input.value.trim();
    if (!content) return;
    if (!forced) {
        input.value = '';
        autoGrow();
        updateSendButton();
        state.socket?.emit('stop-typing');
    }
    state.unreadMarker = null;

    // Cœurs envoyés à la suite : on fait grimper le compteur du dernier cœur (combo)
    if (content === HEART_MESSAGE) {
        const target = comboTarget();
        if (target) { addHeart(target); return; }
    }

    const clientId = `c${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    const pending = {
        id: clientId, client_id: clientId, pending: true, sender_id: state.user.id, content, created_at: new Date().toISOString(),
        reactions: []
    };
    state.messages.push(pending);
    renderMessages(true);

    const fallback = async () => {
        try {
            const m = await api('/api/chat/messages', { method: 'POST', body: { content } });
            state.messages = state.messages.filter(x => x !== pending);
            pushMessage(m);
        } catch (err) {
            if (isOfflineError(err)) {
                // Hors ligne : le message attend sur l'appareil et partira au retour du réseau
                queueRequest({ type: 'message', path: '/api/chat/messages', method: 'POST', body: { content }, clientId });
                pending.queued = true;
                renderMessages(true);
                return;
            }
            state.messages = state.messages.filter(x => x !== pending);
            renderMessages();
            if (content !== HEART_MESSAGE) input.value = content;
            updateSendButton();
            toast(err.message, 'error');
        }
    };

    if (state.socket?.connected && navigator.onLine) {
        const timer = setTimeout(() => { if (pending.pending) fallback(); }, 8000);
        state.socket.emit('send-message', { content, clientId }, (res) => {
            clearTimeout(timer);
            if (!res?.ok && pending.pending) fallback();
        });
    } else {
        fallback();
    }
}
