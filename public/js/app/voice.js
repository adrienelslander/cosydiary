/* ============================================================
   Messages vocaux — « maintenir pour parler »
   On maintient le micro pour enregistrer (3 min max), on relâche
   pour envoyer ; glisser le doigt jusqu'à la corbeille (au-dessus
   du micro) puis relâcher annule. Au clavier : maintenir Espace ou
   Entrée sur le micro, Échap pour annuler.
   Lecture dans la bulle (une seule à la fois).
   ============================================================ */

const VOICE_MAX_S = 180;
const voiceRec = { recorder: null, stream: null, chunks: [], started: 0, timer: null, cancelled: false, mime: '' };
const voiceSupported = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
const isRecording = () => !!voiceRec.recorder;
const fmtVoice = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function pickAudioMime() {
    const list = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
    return list.find(t => MediaRecorder.isTypeSupported?.(t)) || '';
}

// Le doigt est-il encore posé sur le micro ? (l'autorisation du micro peut arriver après)
const press = { active: false, overTrash: false, pointerId: null };

async function startVoice() {
    if (isRecording()) return;
    let stream;
    try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
        press.active = false;
        lockSelection(false);
        toast(e.name === 'NotAllowedError' ? 'Autorisez le micro pour enregistrer un message vocal' : 'Micro indisponible', 'error');
        return;
    }
    // Relâché pendant la demande d'autorisation : rien n'est enregistré
    if (!press.active) {
        stream.getTracks().forEach(t => t.stop());
        toast('Maintenez le micro appuyé pendant que vous parlez', 'hint');
        return;
    }
    voiceRec.stream = stream;
    voiceRec.mime = pickAudioMime();
    voiceRec.recorder = new MediaRecorder(stream, voiceRec.mime ? { mimeType: voiceRec.mime } : undefined);
    voiceRec.chunks = [];
    voiceRec.cancelled = false;
    voiceRec.recorder.ondataavailable = (e) => { if (e.data.size) voiceRec.chunks.push(e.data); };
    voiceRec.recorder.onstop = onVoiceStop;
    voiceRec.recorder.start(250);
    voiceRec.started = Date.now();
    navigator.vibrate?.(10);
    $('#chatForm').classList.add('recording');
    $('#chatRec').classList.remove('hidden');
    $('#recTrash').classList.remove('hidden');
    $('#recTime').textContent = '0:00';
    setTrashHover(false);
    voiceRec.timer = setInterval(() => {
        const s = (Date.now() - voiceRec.started) / 1000;
        $('#recTime').textContent = fmtVoice(s);
        if (s >= VOICE_MAX_S) { press.active = false; stopVoice(false); }
    }, 250);
    updateSendButton();
}

function setTrashHover(on) {
    press.overTrash = on;
    $('#recTrash').classList.toggle('active', on);
    $('#chatForm').classList.toggle('cancelling', on);
    $('#recHint').textContent = on ? 'Relâchez pour supprimer' : 'Relâchez pour envoyer';
    if (on) navigator.vibrate?.(8);
}

/** Le doigt est-il sur la corbeille (avec une marge généreuse) ? */
function overTrash(x, y) {
    const r = $('#recTrash').getBoundingClientRect();
    const m = 24;
    return x >= r.left - m && x <= r.right + m && y >= r.top - m && y <= r.bottom + m;
}

/* Pendant l'appui : aucune sélection de texte, aucun menu (iPhone) */
const noSelect = (e) => e.preventDefault();
function lockSelection(on) {
    document.body.classList.toggle('voice-pressing', on);
    if (on) {
        if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
        document.addEventListener('selectstart', noSelect);
    } else {
        document.removeEventListener('selectstart', noSelect);
    }
    window.getSelection()?.removeAllRanges();
}

function endPress(cancel) {
    if (!press.active) return;
    press.active = false;
    lockSelection(false);
    const cancelled = cancel || press.overTrash;
    if (isRecording()) stopVoice(cancelled);
}

function stopVoice(cancel) {
    if (!isRecording()) return;
    voiceRec.cancelled = !!cancel;
    voiceRec.duration = (Date.now() - voiceRec.started) / 1000;
    clearInterval(voiceRec.timer);
    try { voiceRec.recorder.stop(); } catch (e) { onVoiceStop(); }
}

function resetVoiceUi() {
    voiceRec.stream?.getTracks().forEach(t => t.stop());
    voiceRec.recorder = null;
    voiceRec.stream = null;
    $('#chatForm').classList.remove('recording', 'cancelling');
    $('#chatRec').classList.add('hidden');
    $('#recTrash').classList.add('hidden');
    updateSendButton();
}

async function onVoiceStop() {
    const chunks = voiceRec.chunks;
    const cancelled = voiceRec.cancelled;
    const duration = voiceRec.duration || 1;
    const type = (voiceRec.recorder?.mimeType || voiceRec.mime || 'audio/webm').split(';')[0];
    resetVoiceUi();
    if (cancelled) { toast('Message vocal annulé', 'hint'); return; }
    if (duration < 0.8 || !chunks.length) { toast('Maintenez le micro appuyé pendant que vous parlez', 'hint'); return; }
    const blob = new Blob(chunks, { type });
    await sendVoice(blob, duration);
}

async function sendVoice(blob, duration) {
    const clientId = `v${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    const replyTo = state.replyTo;
    const pending = {
        id: clientId, client_id: clientId, pending: true, sender_id: state.user.id, kind: 'voice',
        content: 'Message vocal', duration: Math.round(duration), localUrl: URL.createObjectURL(blob), created_at: new Date().toISOString(),
        reactions: [], ...(replyTo ? pendingReplyFields() : {})
    };
    cancelReply();
    state.messages.push(pending);
    renderMessages(true);
    const fd = new FormData();
    const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
    fd.append('audio', blob, `vocal.${ext}`);
    fd.append('duration', String(Math.round(duration)));
    fd.append('clientId', clientId);
    if (replyTo) fd.append('replyTo', String(replyTo));
    try {
        const res = await fetch('/api/chat/voice', {
            method: 'POST', body: fd, credentials: 'same-origin',
            headers: state.socket?.id ? { 'X-Socket-Id': state.socket.id } : {}
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Envoi impossible');
        pushMessage(data);
    } catch (err) {
        state.messages = state.messages.filter(x => x !== pending);
        renderMessages();
        toast(err.message, 'error');
    }
}

/* ---------- Bulle et lecture ---------- */
function voiceBubbleHtml(m) {
    const src = m.localUrl || (m.attachment ? `/uploads/${m.attachment}` : '');
    const bars = Array.from({ length: 28 }, (_, i) => {
        const h = 30 + Math.round(Math.abs(Math.sin((i + 1) * 1.7 + (Number(m.duration) || 1))) * 70);
        return `<i style="height:${h}%"></i>`;
    }).join('');
    return `<span class="voice" data-src="${esc(src)}" data-duration="${Number(m.duration) || 0}">
        <button type="button" class="voice-play" aria-label="Écouter le message vocal">${icon('play')}</button>
        <span class="voice-wave" aria-hidden="true">${bars}<span class="voice-progress"></span></span>
        <span class="voice-time">${fmtVoice(Number(m.duration) || 0)}</span>
    </span>`;
}

const voicePlayer = { audio: null, el: null };
function toggleVoice(el) {
    const src = el.dataset.src;
    if (!src) return;
    if (voicePlayer.el === el && voicePlayer.audio && !voicePlayer.audio.paused) { voicePlayer.audio.pause(); return; }
    if (voicePlayer.el !== el) {
        voicePlayer.audio?.pause();
        if (voicePlayer.el) setVoiceUi(voicePlayer.el, false, 0);
        voicePlayer.audio = new Audio(src);
        voicePlayer.el = el;
        const a = voicePlayer.audio;
        a.addEventListener('timeupdate', () => {
            const total = isFinite(a.duration) && a.duration ? a.duration : Number(el.dataset.duration) || 1;
            setVoiceUi(el, !a.paused, a.currentTime / total, a.currentTime);
        });
        a.addEventListener('pause', () => setVoiceUi(el, false));
        a.addEventListener('play', () => setVoiceUi(el, true));
        a.addEventListener('ended', () => { setVoiceUi(el, false, 0); voicePlayer.el = null; voicePlayer.audio = null; });
        a.addEventListener('error', () => { toast('Lecture impossible', 'error'); setVoiceUi(el, false, 0); });
    }
    voicePlayer.audio.play().catch(() => toast('Lecture impossible', 'error'));
}

function setVoiceUi(el, playing, ratio, current) {
    if (!el.isConnected) return;
    el.classList.toggle('playing', playing);
    const btn = el.querySelector('.voice-play');
    btn.innerHTML = icon(playing ? 'pause' : 'play');
    btn.setAttribute('aria-label', playing ? 'Mettre en pause' : 'Écouter le message vocal');
    if (ratio !== undefined) el.querySelector('.voice-progress').style.width = `${Math.min(100, ratio * 100)}%`;
    if (current !== undefined) el.querySelector('.voice-time').textContent = fmtVoice(current);
    else if (!playing && ratio === 0) el.querySelector('.voice-time').textContent = fmtVoice(Number(el.dataset.duration) || 0);
}

/* ---------- Maintenir pour parler ---------- */
document.addEventListener('pointerdown', (e) => {
    const mic = e.target.closest('#chatMic');
    if (!mic || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    press.active = true;
    press.pointerId = e.pointerId;
    lockSelection(true);
    try { mic.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    startVoice();
});
document.addEventListener('pointermove', (e) => {
    if (!press.active || e.pointerId !== press.pointerId || !isRecording()) return;
    const on = overTrash(e.clientX, e.clientY);
    if (on !== press.overTrash) setTrashHover(on);
});
document.addEventListener('pointerup', (e) => { if (e.pointerId === press.pointerId) endPress(false); });
document.addEventListener('pointercancel', (e) => { if (e.pointerId === press.pointerId) endPress(true); });
// Pas de menu contextuel / sélection pendant l'appui long sur le micro
document.addEventListener('contextmenu', (e) => { if (e.target.closest('#chatMic') || press.active) e.preventDefault(); });
// iPhone : l'appui long déclencherait la loupe / la sélection du champ voisin
document.addEventListener('touchstart', (e) => { if (e.target.closest('#chatMic')) e.preventDefault(); }, { passive: false });

// Clavier : maintenir Espace ou Entrée sur le micro ; Échap annule
document.addEventListener('keydown', (e) => {
    if (e.target.id === 'chatMic' && (e.key === ' ' || e.key === 'Enter')) {
        e.preventDefault();
        if (!e.repeat && !press.active) { press.active = true; press.pointerId = 'clavier'; startVoice(); }
    } else if (e.key === 'Escape' && press.active) {
        e.preventDefault();
        e.stopPropagation();
        endPress(true);
    }
}, true);
document.addEventListener('keyup', (e) => {
    if (e.target.id === 'chatMic' && (e.key === ' ' || e.key === 'Enter')) endPress(false);
});

document.addEventListener('click', (e) => {
    if (e.target.closest('#chatMic')) { e.preventDefault(); return; }
    const v = e.target.closest('.voice');
    if (v) { e.preventDefault(); toggleVoice(v); }
});
