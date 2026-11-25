/* Cosy Diary — couple : liaison, invitations */
'use strict';

// ==========================================================
// Nous deux
// ==========================================================
async function loadNous() {
    renderYearCard();
    const linked = hasPartner();
    $('#linkCard').classList.toggle('hidden', linked);
    $('#coupleView').classList.toggle('hidden', !linked);

    if (!linked) {
        $('#myCode').textContent = state.user?.coupleCode || '········';
        $('#shareInvite').classList.toggle('hidden', !navigator.share);
        loadLinkRequests();
        return;
    }

    const u = state.user;
    const p = u.partner || {};
    $('#nousPartnerName').textContent = p.username || '';
    setAvatar($('#nousPartnerAvatar'), p);
    setPartnerOnline(state.partnerOnline);

    const start = parseDate(u.coupleStartDate);
    if (start) {
        const { y, m, d } = duration(start);
        $('#nousSince').textContent = `Ensemble depuis le ${fmtDate(u.coupleStartDate)}`;
        $('#nousDuration').innerHTML = `
            <div><span class="n">${y}</span><span class="u">an${y > 1 ? 's' : ''}</span></div>
            <div><span class="n">${m}</span><span class="u">mois</span></div>
            <div><span class="n">${d}</span><span class="u">jour${d > 1 ? 's' : ''}</span></div>`;
        $('#nousDuration').classList.remove('hidden');
    } else {
        $('#nousSince').innerHTML = '<a href="#profile" data-nav="profile">Ajouter la date de début de votre histoire</a>';
        $('#nousDuration').classList.add('hidden');
    }

    try {
        await ensureDates(true);
        renderDates();
    } catch (e) { toast(e.message, 'error'); }
}

function onLinked(data) {
    saveSession(data);
    state.activities = state.photos = state.dates = state.stats = state.wishes = null;
    toast('Vous êtes maintenant liés');
    refreshMe();
}

async function linkPartner(e) {
    e.preventDefault();
    const code = $('#linkCode').value.trim().toUpperCase();
    $('#linkError').textContent = '';
    if (!code) { $('#linkError').textContent = 'Entrez le code de votre moitié.'; return; }
    try {
        const data = await api('/api/auth/link-requests', { method: 'POST', body: { coupleCode: code } });
        $('#linkCode').value = '';
        if (data.pending) {
            toast(data.message, 'hint');
            loadLinkRequests();
        } else {
            onLinked(data);
        }
    } catch (err) {
        $('#linkError').textContent = err.message;
    }
}

async function loadLinkRequests() {
    try {
        const { incoming, outgoing } = await api('/api/auth/link-requests');
        $('#incomingRequests').classList.toggle('hidden', !incoming.length);
        $('#incomingList').innerHTML = incoming.map(r => `
            <div class="event">
                <span class="avatar partner" data-req-avatar="${r.id}">${esc(initial(r.username))}</span>
                <div class="event-body"><div class="event-title">${esc(r.username)}</div><div class="event-date">souhaite relier son compte au vôtre</div></div>
                <div style="display:flex;gap:.4rem">
                    <button class="btn btn-primary btn-sm" data-action="accept-request" data-id="${r.id}">Accepter</button>
                    <button class="btn btn-ghost btn-sm" data-action="decline-request" data-id="${r.id}">Refuser</button>
                </div>
            </div>`).join('');
        incoming.forEach(r => setAvatar($(`[data-req-avatar="${r.id}"]`), r));
        $('#outgoingList').innerHTML = outgoing.map(r => `
            <div class="outgoing-item">${icon('hourglass', 'ic-sm')}<span>Demande envoyée à <strong>${esc(r.username)}</strong>, en attente de sa réponse
                <button class="link-btn" data-action="cancel-request" data-id="${r.id}">Annuler</button></div>`).join('');
    } catch (e) { /* hors ligne */ }
}

async function answerRequest(id, accept) {
    try {
        if (accept) {
            onLinked(await api(`/api/auth/link-requests/${id}/accept`, { method: 'POST' }));
        } else {
            await api(`/api/auth/link-requests/${id}`, { method: 'DELETE' });
            loadLinkRequests();
        }
    } catch (err) { toast(err.message, 'error'); }
}

async function createInvite() {
    try {
        const { url } = await api('/api/auth/invitations', { method: 'POST' });
        $('#inviteUrl').value = url;
        $('#inviteBox').classList.remove('hidden');
        $('#inviteUrl').select();
    } catch (err) { toast(err.message, 'error'); }
}

async function shareInvite() {
    try {
        await navigator.share({ title: 'Cosy Diary', text: 'Rejoins-moi sur notre journal à deux', url: $('#inviteUrl').value });
    } catch (e) { /* annulé */ }
}

async function copyText(text, message) {
    if (!text) return;
    try {
        await navigator.clipboard.writeText(text);
    } catch (e) {
        const ta = Object.assign(document.createElement('textarea'), { value: text });
        ta.style.cssText = 'position:fixed;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
    }
    toast(message);
}

const copyCode = () => copyText(state.user?.coupleCode, 'Code copié !');

function unlinkPartner() {
    $('#unlinkText').textContent = `Vous ne partagerez plus votre journal avec ${partnerName()}.`;
    $('#unlinkCopy').checked = true;
    openModal('unlinkModal');
}

async function confirmUnlink(e) {
    e.preventDefault();
    try {
        saveSession(await api('/api/auth/unlink-partner', { method: 'POST', body: { keepCopy: $('#unlinkCopy').checked } }));
        closeModal('unlinkModal');
        state.activities = state.photos = state.dates = state.stats = state.wishes = null;
        state.messages = [];
        toast('Comptes déliés');
        renderIdentity();
        refreshMe();
    } catch (err) { toast(err.message, 'error'); }
}
