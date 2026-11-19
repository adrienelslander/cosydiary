/* Cosy Diary — application installable (PWA) : service worker, installation, mises à jour */
'use strict';

(function () {
    const ua = navigator.userAgent;
    const isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    let deferredPrompt = null;
    const listeners = { install: [], update: [] };
    // Version de cette page (chaque script est chargé en « ?v=x.y.z »)
    const PAGE_VERSION = (() => { try { return new URL(document.currentScript.src).searchParams.get('v'); } catch (e) { return null; } })();
    let lastShown = Date.now(); // ouverture ou retour au premier plan
    let reloading = false;
    let silentActivation = false;
    const emit = (name, arg) => listeners[name].forEach(fn => { try { fn(arg); } catch (e) { /* ignore */ } });

    const PWA = {
        isIOS,
        isStandalone,
        registration: null,
        get canInstall() { return !!deferredPrompt; },
        async install() {
            if (!deferredPrompt) return false;
            deferredPrompt.prompt();
            const choice = await deferredPrompt.userChoice.catch(() => null);
            deferredPrompt = null;
            emit('install', false);
            return choice && choice.outcome === 'accepted';
        },
        on(name, fn) { listeners[name].push(fn); },
        applyUpdate() {
            const waiting = PWA.registration && PWA.registration.waiting;
            if (waiting) waiting.postMessage('skip-waiting');
            else location.reload();
        },
        clearData() {
            navigator.serviceWorker?.controller?.postMessage('clear-data');
        }
    };
    window.CosyPWA = PWA;

    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredPrompt = e;
        emit('install', true);
    });
    window.addEventListener('appinstalled', () => {
        deferredPrompt = null;
        emit('install', false);
    });

    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;

    /* ---------- Mises à jour automatiques ----------
     * À l'ouverture de l'application (ou quand elle revient au premier plan),
     * on demande au serveur sa version. Si elle est plus récente, l'application
     * se recharge d'elle-même — sauf si l'on est en train d'écrire ou d'envoyer
     * des photos : un bandeau « Mettre à jour » est alors proposé. */
    const isBusy = () => {
        if (window.state?.uploading) return true;
        if (document.querySelector('.modal-backdrop.open')) return true;
        const el = document.activeElement;
        if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return true;
        const chat = document.getElementById('chatInput');
        return !!(chat && chat.value.trim());
    };
    const justOpened = () => Date.now() - lastShown < 20000;

    function applyNow() {
        if (reloading) return;
        silentActivation = false;
        document.documentElement.classList.add('app-updating');
        const waiting = PWA.registration && PWA.registration.waiting;
        if (waiting && navigator.serviceWorker.controller) {
            waiting.postMessage('skip-waiting'); // → controllerchange → rechargement
            setTimeout(() => { if (!reloading) { reloading = true; location.reload(); } }, 4000);
        } else {
            reloading = true;
            location.reload();
        }
    }

    function updateAvailable() {
        if (!isBusy() && justOpened()) applyNow();
        else emit('update', PWA.registration);
    }

    // Attend que le nouveau service worker soit prêt (5 s max)
    function waitForWaiting(reg) {
        return new Promise(resolve => {
            if (reg.waiting) return resolve();
            const done = setTimeout(resolve, 5000);
            const watch = (sw) => sw && sw.addEventListener('statechange', () => {
                if (sw.state === 'installed' || sw.state === 'redundant') { clearTimeout(done); resolve(); }
            });
            watch(reg.installing);
            reg.addEventListener('updatefound', () => watch(reg.installing), { once: true });
        });
    }

    let checking = false;
    async function checkForUpdate() {
        if (checking || !PAGE_VERSION || !navigator.onLine) return;
        checking = true;
        try {
            const res = await fetch('/api/version', { cache: 'no-store', credentials: 'same-origin' });
            const { version } = await res.json();
            if (!version || version === PAGE_VERSION) return;
            // Garde-fou : jamais deux rechargements de suite pour la même version
            const key = 'cosy-updated-to';
            try { if (sessionStorage.getItem(key) === version) return; sessionStorage.setItem(key, version); } catch (e) { /* navigation privée */ }
            const reg = PWA.registration;
            if (reg) { await reg.update().catch(() => {}); await waitForWaiting(reg); }
            updateAvailable();
        } catch (e) { /* hors ligne : on réessaiera */ } finally { checking = false; }
    }
    PWA.checkForUpdate = checkForUpdate;

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        lastShown = Date.now();
        checkForUpdate();
    });
    window.addEventListener('online', () => checkForUpdate());

    window.addEventListener('load', async () => {
        try {
            const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
            PWA.registration = reg;

            // Nouveau service worker prêt. Si la page affichée est déjà la dernière version
            // (cas habituel : l'application vient d'être ouverte), on l'active sans recharger.
            const notify = async () => {
                if (!reg.waiting || !navigator.serviceWorker.controller) return;
                try {
                    const { version } = await (await fetch('/api/version', { cache: 'no-store' })).json();
                    if (version && version === PAGE_VERSION) { silentActivation = true; reg.waiting.postMessage('skip-waiting'); return; }
                } catch (e) { /* hors ligne */ }
                updateAvailable();
            };
            notify();
            reg.addEventListener('updatefound', () => {
                const sw = reg.installing;
                if (!sw) return;
                sw.addEventListener('statechange', () => { if (sw.state === 'installed') notify(); });
            });
            // Application restée ouverte longtemps : vérification toutes les 30 minutes
            setInterval(() => { reg.update().catch(() => {}); checkForUpdate(); }, 30 * 60 * 1000);
        } catch (e) { /* le site fonctionne sans service worker */ }
        checkForUpdate();
    });

    // Recharger uniquement lors d'une MISE À JOUR (pas à la toute première installation)
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading || !hadController || silentActivation) return;
        reloading = true;
        location.reload();
    });

    // Clic sur une notification alors que l'app est déjà ouverte
    navigator.serviceWorker.addEventListener('message', (e) => {
        if (e.data && e.data.type === 'navigate' && e.data.url) {
            const target = new URL(e.data.url);
            if (target.pathname === location.pathname) location.hash = target.hash;
            else location.href = target.href;
        }
    });
})();
