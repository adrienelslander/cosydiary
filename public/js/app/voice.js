/* ============================================================
   Messages vocaux
   Micro → enregistrement (3 min max) → bouton d'envoi ; la
   corbeille annule. Lecture dans la bulle (une seule à la fois).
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

async function startVoice() {
    if (isRecording()) return;
    try {
        voiceRec.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
        toast(e.name === 'NotAllowedError' ? 'Autorisez le micro pour enregistrer un message vocal' : 'Micro indisponible', 'error');
        return;
    }
    voiceRec.mime = pickAudioMime();
    voiceRec.recorder = new MediaRecorder(voiceRec.stream, voiceRec.mime ? { mimeType: voiceRec.mime } : undefined);
    voiceRec.chunks = [];
    voiceRec.cancelled = false;
    voiceRec.recorder.ondataavailable = (e) => { if (e.data.size) voiceRec.chunks.push(e.data); };
    voiceRec.recorder.onstop = onVoiceStop;
    voiceRec.recorder.start(250);
    voiceRec.started = Date.now();
    navigator.vibrate?.(10);
    $('#chatForm').classList.add('recording');
    $('#chatRec').classList.remove('hidden');
    $('#recTime').textContent = '0:00';
    voiceRec.timer = setInterval(() => {
        const s = (Date.now() - voiceRec.started) / 1000;
        $('#recTime').textContent = fmtVoice(s);
        if (s >= VOICE_MAX_S) stopVoice(false);
    }, 250);
    updateSendButton();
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
    $('#chatForm').classList.remove('recording');
    $('#chatRec').classList.add('hidden');
    updateSendButton();
}

async function onVoiceStop() {
    const chunks = voiceRec.chunks;
    const cancelled = voiceRec.cancelled;
    const duration = voiceRec.duration || 1;
    const type = (voiceRec.recorder?.mimeType || voiceRec.mime || 'audio/webm').split(';')[0];
    resetVoiceUi();
    if (cancelled) { toast('Message vocal annulé'); return; }
    if (duration < 0.8 || !chunks.length) { toast('Maintenez l\'enregistrement un peu plus longtemps', 'error'); return; }
    const blob = new Blob(chunks, { type });
    await sendVoice(blob, duration);
}

async function sendVoice(blob, duration) {
    const clientId = `v${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    const pending = {
        id: clientId, client_id: clientId, pending: true, sender_id: state.user.id, kind: 'voice',
        content: 'Message vocal', duration: Math.round(duration), localUrl: URL.createObjectURL(blob), created_at: new Date().toISOString()
    };
    state.messages.push(pending);
    renderMessages(true);
    const fd = new FormData();
    const ext = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
    fd.append('audio', blob, `vocal.${ext}`);
    fd.append('duration', String(Math.round(duration)));
    fd.append('clientId', clientId);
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

document.addEventListener('click', (e) => {
    if (e.target.closest('#chatMic')) { e.preventDefault(); startVoice(); return; }
    if (e.target.closest('#recCancel')) { e.preventDefault(); stopVoice(true); return; }
    const v = e.target.closest('.voice');
    if (v) { e.preventDefault(); toggleVoice(v); }
});
