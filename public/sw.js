/* Cosy Diary — Service worker
 * - Application utilisable hors ligne (dernières données consultées)
 * - Photos mises en cache au fil de la navigation
 * - Notifications push
 * Le numéro de version est mis à jour à chaque déploiement : les anciens caches sont supprimés.
 */
const VERSION = '4.1.0';
const STATIC_CACHE = `cosy-static-${VERSION}`;
const DATA_CACHE = 'cosy-data';
const PHOTO_CACHE = 'cosy-photos';
const MAX_PHOTOS = 600;

const PRECACHE = [
    '/app',
    '/offline.html',
    '/welcome.html',
    '/login.html',
    '/register.html',
    `/css/main.css?v=${VERSION}`,
    `/css/fonts.css?v=${VERSION}`,
    `/js/theme.js?v=${VERSION}`,
    `/js/install-gate.js?v=${VERSION}`,
    `/js/app/core.js?v=${VERSION}`,
    `/js/app/datefield.js?v=${VERSION}`,
    `/js/app/home.js?v=${VERSION}`,
    `/js/app/dates.js?v=${VERSION}`,
    `/js/app/journal.js?v=${VERSION}`,
    `/js/app/album.js?v=${VERSION}`,
    `/js/app/chat.js?v=${VERSION}`,
    `/js/app/hearts.js?v=${VERSION}`,
    `/js/app/reactions.js?v=${VERSION}`,
    `/js/app/mood.js?v=${VERSION}`,
    `/js/app/arrows.js?v=${VERSION}`,
    `/js/app/tabbar.js?v=${VERSION}`,
    `/js/app/tour.js?v=${VERSION}`,
    `/js/app/qotd.js?v=${VERSION}`,
    `/js/app/recap.js?v=${VERSION}`,
    `/js/app/map.js?v=${VERSION}`,
    `/js/app/voice.js?v=${VERSION}`,
    `/js/app/outbox.js?v=${VERSION}`,
    `/js/app/films.js?v=${VERSION}`,
    `/js/book.js?v=${VERSION}`,
    `/css/book.css?v=${VERSION}`,
    `/js/app/nous.js?v=${VERSION}`,
    `/js/app/account.js?v=${VERSION}`,
    `/js/app/wishes.js?v=${VERSION}`,
    `/js/app/pwa-ui.js?v=${VERSION}`,
    `/js/app/desktop.js?v=${VERSION}`,
    `/js/exif.js?v=${VERSION}`,
    `/js/auth.js?v=${VERSION}`,
    `/js/landing.js?v=${VERSION}`,
    `/css/landing.css?v=${VERSION}`,
    `/js/pwa.js?v=${VERSION}`,
    '/socket.io/socket.io.js',
    '/fonts/Fraunces-normal-latin.woff2',
    '/fonts/Fraunces-italic-latin.woff2',
    '/fonts/DMSans-normal-latin.woff2',
    '/icons/favicon-64.png',
    '/icons/icon-192.png',
    '/icons/badge-96.png',
    '/manifest.webmanifest'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(STATIC_CACHE)
            .then(cache => Promise.all(PRECACHE.map(url => cache.add(url).catch(() => null))))
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(keys
            .filter(k => k.startsWith('cosy-static-') && k !== STATIC_CACHE)
            .map(k => caches.delete(k)));
        await self.clients.claim();
    })());
});

self.addEventListener('message', (event) => {
    if (event.data === 'skip-waiting') self.skipWaiting();
    // L'application ouverte communique le nombre de messages non lus (elle met
    // elle-même la pastille à jour ; on le retient pour les prochaines notifications)
    if (event.data && event.data.type === 'badge') chatUnread = Number(event.data.unread) || 0;
    if (event.data === 'clear-data') {
        event.waitUntil(Promise.all([caches.delete(DATA_CACHE), caches.delete(PHOTO_CACHE)]));
    }
});

async function trimCache(name, max) {
    const cache = await caches.open(name);
    const keys = await cache.keys();
    for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

async function networkFirst(request, cacheName, fallbackUrl) {
    const cache = await caches.open(cacheName);
    try {
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        // Session expirée ou révoquée : on efface les données privées gardées sur l'appareil
        if (response.status === 401 && cacheName === DATA_CACHE) {
            await Promise.all([caches.delete(DATA_CACHE), caches.delete(PHOTO_CACHE)]);
        }
        return response;
    } catch (e) {
        const cached = await cache.match(request) || (fallbackUrl && await caches.match(fallbackUrl));
        if (cached) return cached;
        throw e;
    }
}

async function cacheFirst(request, cacheName) {
    const cached = await caches.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok) {
        const cache = await caches.open(cacheName);
        cache.put(request, response.clone());
        if (cacheName === PHOTO_CACHE) trimCache(PHOTO_CACHE, MAX_PHOTOS);
    }
    return response;
}

async function staleWhileRevalidate(request) {
    const cache = await caches.open(STATIC_CACHE);
    const cached = await cache.match(request);
    const network = fetch(request).then(res => {
        if (res.ok) cache.put(request, res.clone());
        return res;
    }).catch(() => cached);
    return cached || network;
}

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    if (url.pathname.startsWith('/socket.io/') && url.search) return; // flux temps réel
    if (url.pathname.startsWith('/api/export')) return;

    // Données : réseau d'abord, dernière version connue si hors ligne
    if (url.pathname.startsWith('/api/')) {
        event.respondWith(networkFirst(request, DATA_CACHE).catch(() =>
            new Response(JSON.stringify({ error: 'Vous êtes hors ligne.' }), {
                status: 503, headers: { 'Content-Type': 'application/json' }
            })));
        return;
    }

    // Photos (noms uniques, jamais modifiées) : cache d'abord
    if (url.pathname.startsWith('/uploads/')) {
        event.respondWith(cacheFirst(request, PHOTO_CACHE));
        return;
    }

    // Pages
    if (request.mode === 'navigate') {
        const isApp = url.pathname === '/app' || url.pathname === '/index.html';
        event.respondWith(networkFirst(request, STATIC_CACHE, isApp ? '/app' : '/offline.html')
            .catch(() => caches.match('/offline.html')));
        return;
    }

    // Fichiers statiques
    event.respondWith(staleWhileRevalidate(request));
});

// ---------- Notifications push ----------
self.addEventListener('push', (event) => {
    let data = {};
    try { data = event.data ? event.data.json() : {}; } catch (e) { data = { body: event.data && event.data.text() }; }
    const title = data.title || 'Cosy Diary';
    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        const visible = windows.some(c => c.visibilityState === 'visible' && c.focused);
        if (visible && data.tag === 'chat') return; // déjà sous les yeux
        if (data.tag === 'chat' && typeof data.badge === 'number') chatUnread = data.badge;
        await self.registration.showNotification(title, {
            body: data.body || '',
            icon: '/icons/icon-192.png',
            badge: '/icons/badge-96.png',
            tag: data.tag || undefined,
            renotify: !!data.tag,
            data: { url: data.url || '/app' }
        });
        await refreshBadge();
    })());
});

// ---------- Pastille sur l'icône (iPhone : application installée, notifications autorisées) ----------
// = messages non lus + autres notifications en attente (souvenirs, photos, rappels…)
let chatUnread = null;
async function refreshBadge() {
    if (!self.navigator.setAppBadge) return;
    try {
        const shown = await self.registration.getNotifications();
        const others = shown.filter(n => n.tag !== 'chat').length;
        const chat = chatUnread !== null ? chatUnread : (shown.some(n => n.tag === 'chat') ? 1 : 0);
        const total = chat + others;
        if (total > 0) await self.navigator.setAppBadge(total);
        else await self.navigator.clearAppBadge();
    } catch (e) { /* pastille non prise en charge */ }
}
self.addEventListener('notificationclose', (event) => { event.waitUntil(refreshBadge()); });

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    if (event.notification.tag === 'chat') chatUnread = 0;
    event.waitUntil(refreshBadge());
    const target = new URL(event.notification.data?.url || '/app', self.location.origin).href;
    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of windows) {
            if (client.url.startsWith(self.location.origin)) {
                await client.focus();
                client.postMessage({ type: 'navigate', url: target });
                return;
            }
        }
        await self.clients.openWindow(target);
    })());
});
