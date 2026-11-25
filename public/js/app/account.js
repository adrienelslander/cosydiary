/* Cosy Diary — profil, photo, sessions, sauvegardes, corbeille */
'use strict';

// ==========================================================
// Profil
// ==========================================================
function renderProfile() {
    loadNotifPrefs();
    const u = state.user || {};
    $('#pfName').value = u.username || '';
    $('#pfEmail').value = u.email || '';
    $('#pwUser').value = u.email || '';
    $('#pfBirthday').value = dateOnly(u.birthday);
    $('#pfBio').value = u.bio || '';
    $('#pfCoupleDate').value = dateOnly(u.coupleStartDate);
    $('#pfGoal').value = u.yearlyGoal || 150;
    $('#profileSince').textContent = u.createdAt ? `Membre depuis ${fmtDate(u.createdAt, { month: 'long', year: 'numeric' })}` : '';
    $('#unlinkRow').classList.toggle('hidden', !hasPartner());
    $('#profileError').textContent = '';
    $('#pfEmailPwField').classList.add('hidden');
    $('#pfEmailPw').value = '';
    renderBackupState();
    renderThemeButtons();
    renderInstallRow();
    renderPushState();
}

function renderThemeButtons() {
    const cur = window.CosyTheme?.get() || 'auto';
    $$('[data-theme-set]').forEach(b => b.classList.toggle('active', b.dataset.themeSet === cur));
}

async function saveProfile(e) {
    e.preventDefault();
    const body = {
        username: $('#pfName').value.trim(),
        email: $('#pfEmail').value.trim(),
        birthday: $('#pfBirthday').value || null,
        bio: $('#pfBio').value.trim() || null,
        coupleStartDate: $('#pfCoupleDate').value || null,
        yearlyGoal: Number($('#pfGoal').value) || 150,
        currentPassword: $('#pfEmailPw').value || undefined
    };
    $('#profileError').textContent = '';
    try {
        const data = await api('/api/auth/profile', { method: 'PUT', body });
        $('#pfEmailPwField').classList.add('hidden');
        $('#pfEmailPw').value = '';
        if (data.step === 'email-code') {
            openEmailCode(data);
            return;
        }
        saveSession(data);
        renderIdentity();
        toast('Profil enregistré');
    } catch (err) {
        $('#profileError').textContent = err.message;
        if (err.data?.needPassword) { $('#pfEmailPwField').classList.remove('hidden'); $('#pfEmailPw').focus(); }
    }
}

/** Nouvelle adresse email : confirmée par le code qu'elle reçoit */
function openEmailCode(data) {
    $('#emailCodeText').textContent = `Pour confirmer votre nouvelle adresse, saisissez le code envoyé à ${data.email}. Votre ancienne adresse reste active d'ici là.`;
    $('#emailCodeForm').dataset.challenge = data.challenge;
    $('#emailCode').value = '';
    $('#emailCodeError').textContent = '';
    openModal('emailCodeModal');
    setTimeout(() => $('#emailCode').focus(), 150);
}

async function confirmEmailCode(e) {
    e.preventDefault();
    $('#emailCodeError').textContent = '';
    try {
        saveSession(await api('/api/auth/verify-email', { method: 'POST', body: { challenge: $('#emailCodeForm').dataset.challenge, code: $('#emailCode').value } }));
        closeModal('emailCodeModal');
        renderIdentity();
        renderProfile();
        toast('Adresse confirmée');
    } catch (err) {
        $('#emailCodeError').textContent = err.message;
    }
}

async function changePassword(e) {
    e.preventDefault();
    const cur = $('#pwCurrent').value;
    const next = $('#pwNew').value;
    $('#pwError').textContent = '';
    if (next.length < 8) { $('#pwError').textContent = 'Au moins 8 caractères.'; return; }
    if (next !== $('#pwConfirm').value) { $('#pwError').textContent = 'Les mots de passe ne correspondent pas.'; return; }
    try {
        const data = await api('/api/auth/change-password', { method: 'POST', body: { currentPassword: cur, newPassword: next } });
        e.target.reset();
        $('#pwUser').value = state.user?.email || '';
        toast(data.message || 'Mot de passe modifié');
    } catch (err) {
        $('#pwError').textContent = err.message;
    }
}

// ==========================================================
// Photo de profil
// ==========================================================
function bindAvatar() {
    const onPick = async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        const fd = new FormData();
        fd.append('avatar', await prepareFile(file));
        try {
            saveSession(await api('/api/auth/avatar', { method: 'POST', body: fd }));
            renderIdentity();
            toast('Photo de profil mise à jour');
        } catch (err) { toast(err.message, 'error'); }
    };
    $('#avatarInput').addEventListener('change', onPick);
    $('#avatarInput2')?.addEventListener('change', onPick);
    const bio = $('#pfBio');
    const count = () => { $('#pfBioCount').textContent = bio.value.length > 1500 ? `${bio.value.length} / 2000` : ''; };
    bio.addEventListener('input', count);
    count();
    $('#avatarRemove').addEventListener('click', async () => {
        try {
            saveSession(await api('/api/auth/avatar', { method: 'DELETE' }));
            renderIdentity();
            toast('Photo retirée');
        } catch (err) { toast(err.message, 'error'); }
    });
}

// ==========================================================
// Sessions, sauvegardes, corbeille
// ==========================================================
async function logoutAll() {
    const ok = await confirmDialog({
        title: 'Déconnecter tous les appareils ?',
        text: 'Tous vos téléphones, ordinateurs et onglets seront déconnectés, y compris celui-ci. Vous devrez vous reconnecter.',
        ok: 'Tout déconnecter'
    });
    if (!ok) return;
    try { await api('/api/auth/logout-all', { method: 'POST' }); } catch (e) { /* déjà déconnecté */ }
    window.CosyPWA?.clearData();
    localStorage.removeItem('user');
    window.location.href = '/login.html';
}

async function renderBackupState() {
    try {
        const { admin, backup, storage } = await api('/api/system/status');
        renderStorage(storage);
        $('#backupCard').classList.toggle('hidden', !admin && !backup);
        $('#backupNow').classList.toggle('hidden', !admin);
        if (!backup) {
            $('#backupState').textContent = 'Aucune sauvegarde pour l\'instant';
            $('#backupHint').textContent = 'La première est faite automatiquement dans les minutes qui suivent le démarrage.';
        } else if (backup.ok) {
            const d = new Date(backup.at);
            $('#backupState').innerHTML = `<span class="state-ok">${icon('check', 'ic-sm')}</span>Dernière sauvegarde : ${d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
            const m = backup.mirror;
            const copy = !m || !m.configured
                ? (admin ? ' · Copie externe non configurée (voir le README : BACKUP_MIRROR_DIR ou BACKUP_RCLONE_REMOTE)' : '')
                : m.ok ? ` · Copie externe faite${admin && m.target ? ` (${m.target})` : ''}`
                    : ` · Copie externe en échec${admin && m.error ? ` : ${m.error}` : ''}`;
            $('#backupHint').textContent = `Chaque nuit, base + ${backup.photos ?? 0} fichiers photo${admin && backup.dir ? ` · ${backup.dir}` : ''}${copy}`;
        } else {
            $('#backupState').innerHTML = `<span class="state-warn">${icon('alert', 'ic-sm')}</span>La dernière sauvegarde a échoué`;
            $('#backupHint').textContent = backup.error || 'Consultez les journaux du serveur.';
        }
    } catch (e) { $('#backupCard').classList.add('hidden'); }
}

const fmtBytes = (b) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1).replace('.', ',')} Go` : `${Math.max(1, Math.round(b / 1024 ** 2))} Mo`);

/** Espace utilisé par le couple (photos, vidéos, vocaux) */
function renderStorage(st) {
    const row = $('#storageRow');
    if (!st || !hasPartner() && !st.used) { row.classList.add('hidden'); return; }
    row.classList.remove('hidden');
    const ratio = st.limit ? Math.min(1, st.used / st.limit) : 0;
    $('#storageText').textContent = st.limit ? `${fmtBytes(st.used)} sur ${fmtBytes(st.limit)}` : `${fmtBytes(st.used)} · sans limite`;
    $('#storageBar').style.width = `${Math.round(ratio * 100)}%`;
    $('#storageBar').parentElement.classList.toggle('hidden', !st.limit);
    $('#storageBar').classList.toggle('full', ratio > 0.9);
}

// ==========================================================
// Supprimer son compte
// ==========================================================
function openDeleteAccount() {
    $('#deleteAccountText').textContent = hasPartner()
        ? `Votre compte sera supprimé et délié. ${partnerName()} garde votre journal commun (souvenirs, photos, conversation), où vous apparaîtrez comme « Ancien compte ».`
        : 'Votre compte et tout son contenu (souvenirs, photos, messages, envies…) seront effacés définitivement. Pensez à télécharger vos données avant.';
    $('#deletePassword').value = '';
    openModal('deleteAccountModal');
    setTimeout(() => $('#deletePassword').focus(), 150);
}

async function confirmDeleteAccount(e) {
    e.preventDefault();
    const btn = e.submitter || $('#deleteAccountForm button[type=submit]');
    btn.disabled = true;
    try {
        await api('/api/auth/delete-account', { method: 'POST', body: { password: $('#deletePassword').value } });
        window.CosyPWA?.clearData();
        localStorage.clear();
        window.location.href = '/?compte-supprime';
    } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
    }
}

async function backupNow() {
    const btn = $('#backupNow');
    btn.disabled = true;
    btn.textContent = 'Sauvegarde…';
    try {
        await api('/api/system/backup', { method: 'POST' });
        toast('Sauvegarde terminée');
    } catch (err) { toast(err.message, 'error'); }
    btn.disabled = false;
    btn.textContent = 'Sauvegarder maintenant';
    renderBackupState();
}

const TRASH_LABEL = { photo: 'Photo', activity: 'Souvenir', wish: 'Envie', date: 'Date', film: 'Film' };
const TRASH_ICON = { photo: 'image', activity: 'book', wish: 'wish', date: 'calendar', film: 'film' };

async function loadTrash() {
    $('#trashList').innerHTML = '<div class="skeleton" style="height:120px"></div>';
    try {
        const { items } = await api('/api/trash');
        $('#emptyTrashBtn').classList.toggle('hidden', !items.length);
        if (!items.length) {
            $('#trashList').innerHTML = `<div class="card">${emptyBlock('trash', 'La corbeille est vide', 'Ce que vous supprimez y reste 30 jours avant d\'être effacé.')}</div>`;
            return;
        }
        $('#trashList').innerHTML = `<div class="card"><div class="event-list">${items.map(i => {
            const left = Math.max(0, Math.ceil((new Date(i.purge_at) - Date.now()) / DAY));
            const visual = i.type === 'photo'
                ? `<img class="trash-thumb" src="/uploads/${esc(i.thumb || i.filename)}" alt="" loading="lazy">`
                : `<div class="event-ic">${icon(TRASH_ICON[i.type])}</div>`;
            return `<div class="event trash-item">
                ${visual}
                <div class="event-body">
                    <div class="event-title">${esc(i.title || (i.type === 'photo' ? 'Photo sans légende' : TRASH_LABEL[i.type]))}</div>
                    <div class="event-date">${TRASH_LABEL[i.type]} · supprimé${i.deleted_by_name ? ` par ${esc(i.deleted_by_name)}` : ''} le ${fmtDate(i.deleted_at, { day: 'numeric', month: 'short' })} · effacé dans ${left} j</div>
                </div>
                <div class="trash-actions">
                    <button class="btn btn-secondary btn-sm" data-action="restore" data-type="${i.type}" data-id="${i.id}">Restaurer</button>
                    <button class="btn btn-ghost btn-sm danger-text" data-action="destroy" data-type="${i.type}" data-id="${i.id}" title="Supprimer définitivement" aria-label="Supprimer définitivement">${icon('trash', 'ic-sm')}<span class="hide-sm">Supprimer</span></button>
                </div>
            </div>`;
        }).join('')}</div></div>`;
    } catch (e) { toast(e.message, 'error'); }
}

async function restoreItem(type, id) {
    try {
        await api(`/api/trash/${type}/${id}/restore`, { method: 'POST' });
        state.activities = state.photos = state.dates = state.wishes = state.stats = null;
        toast('Restauré');
        loadTrash();
    } catch (err) { toast(err.message, 'error'); }
}

async function destroyItem(type, id) {
    const ok = await confirmDialog({ title: 'Supprimer définitivement ?', text: 'Cet élément sera effacé pour vous deux. Cette fois, c\'est irréversible.', ok: 'Supprimer définitivement' });
    if (!ok) return;
    try {
        await api(`/api/trash/${type}/${id}`, { method: 'DELETE' });
        loadTrash();
    } catch (err) { toast(err.message, 'error'); }
}

async function emptyTrash() {
    const ok = await confirmDialog({ title: 'Vider la corbeille ?', text: 'Tous les éléments seront effacés définitivement, pour vous deux.', ok: 'Vider' });
    if (!ok) return;
    try {
        const { deleted } = await api('/api/trash', { method: 'DELETE' });
        toast(`${deleted} élément(s) effacé(s)`);
        loadTrash();
    } catch (err) { toast(err.message, 'error'); }
}
