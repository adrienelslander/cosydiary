/* Cosy Diary — application installable (PWA) : service worker, installation, mises à jour */
'use strict';

(function () {
    const ua = navigator.userAgent;
    const isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    let deferredPrompt = null;
    const listeners = { install: [], update: [] };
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

    window.addEventListener('load', async () => {
        try {
            const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
            PWA.registration = reg;

            const notify = () => { if (reg.waiting && navigator.serviceWorker.controller) emit('update', reg); };
            notify();
            reg.addEventListener('updatefound', () => {
                const sw = reg.installing;
                if (!sw) return;
                sw.addEventListener('statechange', () => { if (sw.state === 'installed') notify(); });
            });
            // Vérifier régulièrement s'il existe une nouvelle version
            setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') reg.update().catch(() => {});
            });
        } catch (e) { /* le site fonctionne sans service worker */ }
    });

    // Recharger uniquement lors d'une MISE À JOUR (pas à la toute première installation)
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloading || !hadController) return;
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
