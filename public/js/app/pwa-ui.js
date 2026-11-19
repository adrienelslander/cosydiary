/* Cosy Diary — application installable et notifications */
'use strict';

// ==========================================================
// Application installable, hors ligne, notifications
// ==========================================================
const PWA = () => window.CosyPWA || { isIOS: false, isStandalone: false, canInstall: false };

function installDismissed() {
    try { return Date.now() - Number(localStorage.getItem('installDismissed') || 0) < 30 * DAY; } catch (e) { return false; }
}

function canOfferInstall() {
    const pwa = PWA();
    return !pwa.isStandalone && (pwa.canInstall || pwa.isIOS);
}

function renderInstallCard() {
    const show = canOfferInstall() && !installDismissed();
    $('#installCard').classList.toggle('hidden', !show);
    if (show) {
        $('#installHint').textContent = PWA().isIOS && !PWA().canInstall
            ? 'Ajoutez-le à l\'écran d\'accueil : plein écran et notifications.'
            : 'Accès en un geste, plein écran, notifications.';
    }
    $('#sidebarInstall').classList.toggle('hidden', !PWA().canInstall);
}

function renderInstallRow() {
    const pwa = PWA();
    const btn = $('#installBtn2');
    if (pwa.isStandalone) {
        $('#installRowHint').textContent = 'Application installée sur cet appareil';
        btn.classList.add('hidden');
    } else if (canOfferInstall()) {
        $('#installRowHint').textContent = 'Plein écran, accès depuis l\'écran d\'accueil';
        btn.classList.remove('hidden');
    } else {
        $('#installRowHint').textContent = 'Depuis le menu de votre navigateur : « Installer » ou « Ajouter à l\'écran d\'accueil »';
        btn.classList.add('hidden');
    }
}

async function installApp() {
    const pwa = PWA();
    if (pwa.canInstall) {
        const ok = await pwa.install();
        if (ok) toast('Cosy Diary est installée');
    } else if (pwa.isIOS) {
        openModal('iosInstallModal');
    }
    renderInstallCard();
    renderInstallRow();
}

function bindPWA() {
    $('#installBtn').addEventListener('click', installApp);
    $('#installBtn2').addEventListener('click', installApp);
    $('#sidebarInstall').addEventListener('click', installApp);
    $('#installDismiss').addEventListener('click', () => {
        try { localStorage.setItem('installDismissed', String(Date.now())); } catch (e) { /* ignore */ }
        renderInstallCard();
    });
    window.CosyPWA?.on('install', () => { renderInstallCard(); if (state.page === 'profile') renderInstallRow(); });
    window.CosyPWA?.on('update', () => $('#updateBanner').classList.remove('hidden'));
    $('#updateBtn').addEventListener('click', () => window.CosyPWA?.applyUpdate());

    const setOffline = () => $('#offlineBanner').classList.toggle('hidden', navigator.onLine);
    window.addEventListener('online', () => { setOffline(); toast('De retour en ligne'); refreshCurrentPage(); });
    window.addEventListener('offline', setOffline);
    setOffline();

    $('#pushToggle').addEventListener('change', (e) => (e.target.checked ? enablePush() : disablePush()));
    $('#pushTest').addEventListener('click', async () => {
        try {
            await api('/api/push/test', { method: 'POST' });
            toast('Notification envoyée');
        } catch (err) { toast(err.message, 'error'); }
    });
}

const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function b64ToUint8(base64) {
    const padding = '='.repeat((4 - (base64.length % 4)) % 4);
    const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, c => c.charCodeAt(0));
}

async function currentPushSub() {
    if (!pushSupported()) return null;
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(null), 3000))]);
    return reg ? reg.pushManager.getSubscription() : null;
}

async function renderPushState() {
    const toggle = $('#pushToggle');
    const hint = $('#pushHint');
    $('#pushTest').classList.add('hidden');
    if (!pushSupported()) {
        toggle.checked = false;
        toggle.disabled = true;
        hint.textContent = PWA().isIOS && !PWA().isStandalone
            ? 'Sur iPhone : installez d\'abord l\'application sur l\'écran d\'accueil'
            : 'Non disponibles sur ce navigateur';
        return;
    }
    if (Notification.permission === 'denied') {
        toggle.checked = false;
        toggle.disabled = true;
        hint.textContent = 'Bloquées : autorisez-les dans les réglages du navigateur';
        return;
    }
    toggle.disabled = false;
    const sub = await currentPushSub().catch(() => null);
    toggle.checked = !!sub && Notification.permission === 'granted';
    $('#pushTest').classList.toggle('hidden', !toggle.checked);
    hint.textContent = toggle.checked
        ? 'Activées sur cet appareil : messages, photos, souvenirs, rappels'
        : 'Messages, nouvelles photos, rappels des dates';
}

async function enablePush() {
    const toggle = $('#pushToggle');
    try {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') throw new Error('Autorisation refusée');
        const { publicKey, enabled } = await api('/api/push/key');
        if (!enabled || !publicKey) throw new Error('Notifications indisponibles sur le serveur');
        const reg = await navigator.serviceWorker.ready;
        let sub = await reg.pushManager.getSubscription();
        if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToUint8(publicKey) });
        await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
        toast('Notifications activées');
    } catch (err) {
        toggle.checked = false;
        toast(err.message || 'Activation impossible', 'error');
    }
    renderPushState();
}

async function disablePush() {
    try {
        const sub = await currentPushSub();
        if (sub) {
            await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
            await sub.unsubscribe();
        }
        toast('Notifications désactivées sur cet appareil');
    } catch (err) { toast(err.message, 'error'); }
    renderPushState();
}
