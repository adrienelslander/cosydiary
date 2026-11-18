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
        toast(`💌 ${d.from} souhaite relier son compte au vôtre`);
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
        showTyping(false);
        if (state.page === 'chat' && document.visibilityState === 'visible') {
            api('/api/chat/mark-read', { method: 'POST' }).catch(() => {});
        } else {
            toast(`💬 ${m.sender_name} : ${m.content.length > 60 ? m.content.slice(0, 60) + '…' : m.content}`);
            refreshUnread();
        }
    });
    socket.on('message-sent', (m) => pushMessage(m));
    socket.on('messages-read', () => {
        state.messages.forEach(m => { if (m.sender_id === state.user.id) m.is_read = 1; });
        if (state.page === 'chat') renderMessages();
    });
    socket.on('message-error', (d) => toast(d.error || 'Message non envoyé', 'error'));
    socket.on('partner-linked', () => { toast('💞 Vos comptes sont maintenant liés !'); refreshMe(); });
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
            profile: [],
            trash: []
        }[d.type] || [];
        if (d.type === 'trash' || state.page === 'trash') { if (state.page === 'trash') loadTrash(); }
        deps.forEach(k => { state[k] = null; });
        if (d.type === 'profile') { refreshMe(); return; }
        if (d.by !== state.user?.id && d.type === 'photos' && state.page !== 'album') {
            toast(`📸 ${d.byName} a mis à jour l'album`);
        }
        refreshCurrentPage();
    });
}

const refreshCurrentPage = debounce(() => {
    // Ne pas perturber une saisie ou la visionneuse : rafraîchissement à la fermeture
    if ($('.modal-backdrop.open') || $('#lightbox.open')) { state.pendingRefresh = true; return; }
    state.pendingRefresh = false;
    if (['home', 'journal', 'album', 'envies', 'nous', 'trash'].includes(state.page)) showPage(state.page);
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
    const st = $('#chatStatus');
    if (st) {
        st.textContent = on ? 'En ligne' : 'Hors ligne';
        st.classList.toggle('on', on);
    }
}

async function refreshUnread() {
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
}

async function loadChat(silent = false) {
    const linked = hasPartner();
    $('#chatNoPartner').classList.toggle('hidden', linked);
    $('#chatBox').classList.toggle('hidden', !linked);
    if (!linked) return;

    const p = state.user.partner || {};
    $('#chatName').textContent = p.username || 'Partenaire';
    const av = $('#chatAvatar');
    av.firstChild.nodeValue = initial(p.username);
    setPartnerOnline(state.partnerOnline);
    setUnread(0);

    try {
        const data = await api('/api/chat/messages');
        state.messages = data.messages;
        state.hasMoreMessages = data.hasMore;
        renderMessages(true);
    } catch (e) {
        if (!silent) toast(e.message, 'error');
    }
    if (!silent && window.matchMedia('(min-width: 901px)').matches) $('#chatInput').focus();
}

async function loadOlderMessages() {
    const first = state.messages[0];
    if (!first) return;
    const body = $('#chatBody');
    const prevHeight = body.scrollHeight;
    try {
        const data = await api(`/api/chat/messages?before=${first.id}`);
        state.messages = [...data.messages, ...state.messages];
        state.hasMoreMessages = data.hasMore;
        renderMessages();
        body.scrollTop = body.scrollHeight - prevHeight;
    } catch (e) { toast(e.message, 'error'); }
}

function pushMessage(m) {
    if (m.client_id) {
        const pending = state.messages.find(x => x.client_id === m.client_id && x.pending);
        if (pending) Object.assign(pending, m, { pending: false });
    }
    if (!state.messages.some(x => x.id === m.id)) state.messages.push(m);
    if (state.page === 'chat') renderMessages(true);
}

function renderMessages(stickToBottom = false) {
    const body = $('#chatBody');
    const nearBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 120;
    const me = state.user.id;
    const msgs = state.messages;

    if (!msgs.length) {
        body.innerHTML = `<div class="chat-empty"><div class="big">💌</div>Écrivez le premier message à ${esc(partnerName())}</div>`;
        return;
    }

    let html = state.hasMoreMessages ? '<button class="btn btn-secondary btn-sm load-older" data-action="load-older">Messages précédents</button>' : '';
    let lastDay = '';
    const lastMineRead = [...msgs].reverse().find(m => m.sender_id === me);

    msgs.forEach((m, i) => {
        const d = new Date(m.created_at);
        const day = d.toDateString();
        if (day !== lastDay) {
            const diff = daysBetween(d, today());
            const label = diff === 0 ? 'Aujourd\'hui' : diff === 1 ? 'Hier' : d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === today().getFullYear() ? undefined : 'numeric' });
            html += `<div class="chat-day">${label}</div>`;
            lastDay = day;
        }
        const next = msgs[i + 1];
        const grouped = next && next.sender_id === m.sender_id && new Date(next.created_at) - d < 120000 && new Date(next.created_at).toDateString() === day;
        const mine = m.sender_id === me;
        const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        const seen = mine && m === lastMineRead && m.is_read ? ' · Vu' : '';
        const del = mine && !m.pending ? `<button class="msg-del" data-action="delete-message" data-id="${m.id}" aria-label="Supprimer le message">${icon('trash', 'ic-sm')}</button>` : '';
        html += `<div class="msg ${mine ? 'me' : 'them'} ${grouped && !seen ? 'grouped' : ''} ${m.pending ? 'pending' : ''}" data-msg="${m.id}">
            ${del}<div class="bubble ${m.content.length > 600 ? 'clamp' : ''}">${linkify(esc(m.content))}</div>${m.content.length > 600 ? '<button class="msg-more" data-action="expand-msg">Afficher tout le message</button>' : ''}<span class="time">${m.pending ? 'Envoi…' : time + seen}</span></div>`;
    });

    if ($('#chatBody .typing')) html += '<div class="typing"><span></span><span></span><span></span></div>';
    body.innerHTML = html;
    if (stickToBottom || nearBottom) body.scrollTop = body.scrollHeight;
}

function linkify(html) {
    return html.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
}

async function deleteMessage(id) {
    if (!(await confirmDialog({ title: 'Supprimer ce message ?', text: 'Il disparaîtra aussi chez votre moitié.' }))) return;
    try {
        await api(`/api/chat/messages/${id}`, { method: 'DELETE' });
        state.messages = state.messages.filter(m => m.id !== id);
        renderMessages();
    } catch (err) { toast(err.message, 'error'); }
}

let typingTimer = null;
function showTyping(on) {
    const body = $('#chatBody');
    const el = $('#chatBody .typing');
    clearTimeout(typingTimer);
    if (on && !el) {
        body.insertAdjacentHTML('beforeend', '<div class="typing"><span></span><span></span><span></span></div>');
        body.scrollTop = body.scrollHeight;
    }
    if (!on && el) el.remove();
    if (on) typingTimer = setTimeout(() => showTyping(false), 6000);
}

function bindChatInput() {
    const input = $('#chatInput');
    let typing = false;
    let stopTimer;
    input.addEventListener('input', () => {
        input.style.height = 'auto';
        input.style.height = Math.min(input.scrollHeight, 140) + 'px';
        if (!state.socket) return;
        if (!typing) { state.socket.emit('typing'); typing = true; }
        clearTimeout(stopTimer);
        stopTimer = setTimeout(() => { state.socket.emit('stop-typing'); typing = false; }, 1500);
    });
    // Appui long sur un de ses messages (mobile) → supprimer
    let pressTimer = null;
    $('#chatBody').addEventListener('touchstart', (e) => {
        const msg = e.target.closest('.msg.me:not(.pending)');
        if (!msg) return;
        pressTimer = setTimeout(() => { navigator.vibrate?.(15); deleteMessage(Number(msg.dataset.msg)); }, 600);
    }, { passive: true });
    ['touchend', 'touchmove', 'touchcancel'].forEach(ev => $('#chatBody').addEventListener(ev, () => clearTimeout(pressTimer), { passive: true }));

    input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(hover: hover)').matches) {
            e.preventDefault();
            sendMessage();
        }
    });
}

async function sendMessage() {
    const input = $('#chatInput');
    const content = input.value.trim();
    if (!content) return;
    input.value = '';
    input.style.height = 'auto';
    state.socket?.emit('stop-typing');

    const clientId = `c${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    const pending = { id: clientId, client_id: clientId, pending: true, sender_id: state.user.id, content, created_at: new Date().toISOString() };
    state.messages.push(pending);
    renderMessages(true);

    const fallback = async () => {
        try {
            const m = await api('/api/chat/messages', { method: 'POST', body: { content } });
            state.messages = state.messages.filter(x => x !== pending);
            pushMessage(m);
        } catch (err) {
            state.messages = state.messages.filter(x => x !== pending);
            renderMessages();
            input.value = content;
            toast(err.message, 'error');
        }
    };

    if (state.socket?.connected) {
        const timer = setTimeout(() => { if (pending.pending) fallback(); }, 8000);
        state.socket.emit('send-message', { content, clientId }, (res) => {
            clearTimeout(timer);
            if (!res?.ok && pending.pending) fallback();
        });
    } else {
        fallback();
    }
}
