/* ==========================================================
   Cosy Diary — application (v4)
   ========================================================== */
'use strict';

const state = {
    token: null,
    user: null,
    page: null,
    stats: null,
    activities: null,
    photos: null,
    dates: null,
    messages: [],
    hasMoreMessages: false,
    socket: null,
    partnerOnline: false,
    journal: { q: '', year: '', cat: '' },
    album: { year: '', order: 'desc', q: '', fav: false },
    lightbox: { list: [], index: 0 },
    uploads: [],
    uploading: false,
    uploadActivityId: null,
    wishes: null,
    editingWish: null
};

const PAGES = ['home', 'journal', 'album', 'envies', 'chat', 'nous', 'profile'];
const PAGE_ALIASES = { dashboard: 'home', activities: 'journal', photos: 'album', partner: 'nous' };

const CATEGORIES = [
    { id: 'sortie', label: 'Sortie', emoji: '🎟️' },
    { id: 'restaurant', label: 'Resto', emoji: '🍽️' },
    { id: 'voyage', label: 'Voyage', emoji: '✈️' },
    { id: 'maison', label: 'Cocooning', emoji: '🏡' },
    { id: 'culture', label: 'Culture', emoji: '🎭' },
    { id: 'sport', label: 'Sport', emoji: '🚴' },
    { id: 'nature', label: 'Nature', emoji: '🌿' },
    { id: 'fete', label: 'Fête', emoji: '🎉' },
    { id: 'autre', label: 'Autre', emoji: '✨' }
];
const CAT = Object.fromEntries(CATEGORIES.map(c => [c.id, c]));

// ==========================================================
// Utilitaires
// ==========================================================
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const icon = (name, cls = '') => `<svg class="ic ${cls}"><use href="#i-${name}"/></svg>`;

/** "2026-02-14" → Date locale (sans décalage de fuseau) */
function parseDate(value) {
    if (!value) return null;
    if (value instanceof Date) return value;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    if (m && value.length <= 10) return new Date(+m[1], +m[2] - 1, +m[3]);
    const d = new Date(value);
    return isNaN(d) ? null : d;
}

function isoDate(d) {
    if (!d) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Normalise une date renvoyée par l'API en "YYYY-MM-DD" (gère aussi les anciens formats ISO) */
function dateOnly(value) {
    if (!value) return '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    return isoDate(parseDate(value));
}

function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
const today = () => startOfDay(new Date());
const DAY = 86400000;
const daysBetween = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / DAY);

function fmtDate(value, opts = { day: 'numeric', month: 'long', year: 'numeric' }) {
    const d = parseDate(value);
    return d ? d.toLocaleDateString('fr-FR', opts) : '';
}

function fmtTime(value) {
    return value ? String(value).substring(0, 5).replace(':', 'h') : '';
}

function plural(n, one, many) { return `${n.toLocaleString('fr-FR')} ${n > 1 ? (many || one + 's') : one}`; }

function initial(name) { return (name || '?').trim().charAt(0).toUpperCase() || '?'; }

function debounce(fn, wait = 250) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), wait); };
}

function timeAgoYears(dateStr) {
    const d = parseDate(dateStr);
    const years = today().getFullYear() - d.getFullYear();
    return years <= 1 ? 'Il y a 1 an' : `Il y a ${years} ans`;
}

/** Durée entre deux dates en années / mois / jours */
function duration(from, to = today()) {
    let y = to.getFullYear() - from.getFullYear();
    let m = to.getMonth() - from.getMonth();
    let d = to.getDate() - from.getDate();
    if (d < 0) {
        m--;
        d += new Date(to.getFullYear(), to.getMonth(), 0).getDate();
    }
    if (m < 0) { y--; m += 12; }
    return { y, m, d };
}

function nextOccurrence(dateStr, from = today()) {
    const d = parseDate(dateStr);
    if (!d) return null;
    let next = new Date(from.getFullYear(), d.getMonth(), d.getDate());
    if (next < from) next = new Date(from.getFullYear() + 1, d.getMonth(), d.getDate());
    return next;
}

// ==========================================================
// API
// ==========================================================
async function api(path, { method = 'GET', body, headers = {} } = {}) {
    const opts = { method, headers: { ...headers }, credentials: 'same-origin' };
    if (state.token) opts.headers.Authorization = `Bearer ${state.token}`;
    if (body instanceof FormData) {
        opts.body = body;
    } else if (body !== undefined) {
        opts.headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body);
    }

    let res;
    try {
        res = await fetch(path, opts);
    } catch (e) {
        throw new Error('Connexion impossible. Vérifiez votre réseau.');
    }

    if (res.status === 401) {
        logout(false);
        throw new Error('Session expirée');
    }
    if (res.status === 204) return null;

    let data = null;
    try { data = await res.json(); } catch (e) { /* réponse vide */ }
    if (!res.ok) {
        if (res.status === 413) throw new Error('Fichier trop lourd pour le serveur.');
        throw new Error(data?.error || 'Une erreur est survenue.');
    }
    return data;
}

function saveSession(data) {
    if (data?.token) {
        state.token = data.token;
        localStorage.setItem('token', data.token);
    }
    if (data?.user) {
        const hadPartner = !!state.user?.partnerId;
        state.user = data.user;
        localStorage.setItem('user', JSON.stringify(data.user));
        if (hadPartner !== !!data.user.partnerId) {
            state.activities = state.photos = state.dates = state.stats = null;
        }
    }
}

async function logout(callApi = true) {
    if (callApi) {
        // Ne plus recevoir de notifications sur cet appareil + effacer les données en cache
        try {
            const reg = await navigator.serviceWorker?.ready;
            const sub = await reg?.pushManager?.getSubscription();
            if (sub) {
                await Promise.race([
                    api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }),
                    new Promise(r => setTimeout(r, 1500))
                ]).catch(() => {});
                await sub.unsubscribe().catch(() => {});
            }
        } catch (e) { /* ignore */ }
        window.CosyPWA?.clearData();
        navigator.clearAppBadge?.().catch(() => {});
        fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    }
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    state.socket?.disconnect();
    window.location.href = callApi ? '/welcome.html' : '/login.html?expired=1';
}

// ==========================================================
// Toasts, modales, confirmation
// ==========================================================
function toast(message, type = 'success') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    $('#toasts').appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, 3500);
}

let lastFocus = null;
function openModal(id) {
    const m = document.getElementById(id);
    if (!$('.modal-backdrop.open')) lastFocus = document.activeElement;
    m.classList.add('open');
    document.body.style.overflow = 'hidden';
    setTimeout(() => m.querySelector('input:not([type=hidden]):not(.sr-only), textarea')?.focus({ preventScroll: true }), 50);
}

function closeModal(id) {
    const m = typeof id === 'string' ? document.getElementById(id) : id;
    m.classList.remove('open');
    if (m.contains(document.activeElement)) document.activeElement.blur();
    if (!$('.modal-backdrop.open') && !$('#lightbox.open')) {
        document.body.style.overflow = '';
        if (lastFocus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
        lastFocus = null;
    }
}

// Garder le focus clavier à l'intérieur de la fenêtre ouverte
document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const container = $$('.modal-backdrop.open').pop() || $('#lightbox.open');
    if (!container) return;
    const items = $$('button:not([disabled]), [href], input:not([type=hidden]):not(.sr-only), select, textarea', container)
        .filter(el => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!container.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
});

function confirmDialog({ title = 'Confirmer', text = '', ok = 'Supprimer' } = {}) {
    return new Promise(resolve => {
        $('#confirmTitle').textContent = title;
        $('#confirmText').textContent = text;
        $('#confirmYes').textContent = ok;
        openModal('confirmModal');
        const done = (v) => {
            closeModal('confirmModal');
            $('#confirmYes').onclick = $('#confirmNo').onclick = null;
            resolve(v);
        };
        $('#confirmYes').onclick = () => done(true);
        $('#confirmNo').onclick = () => done(false);
    });
}

document.addEventListener('click', (e) => {
    const closer = e.target.closest('[data-close]');
    if (closer) closeModal(closer.closest('.modal-backdrop'));
    if (e.target.classList.contains('modal-backdrop')) closeModal(e.target);
    if (!e.target.closest('.menu-wrap')) $$('.menu.open').forEach(m => m.classList.remove('open'));
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if ($('#lightbox.open')) return closeLightbox();
        const open = $$('.modal-backdrop.open').pop();
        if (open) closeModal(open);
    }
});

// ==========================================================
// Initialisation
// ==========================================================
document.addEventListener('DOMContentLoaded', init);

async function init() {
    state.token = localStorage.getItem('token');
    if (!state.token) {
        window.location.replace('/welcome.html');
        return;
    }
    try { state.user = JSON.parse(localStorage.getItem('user') || 'null'); } catch (e) { state.user = null; }

    try {
        saveSession(await api('/api/auth/me'));
    } catch (e) {
        if (!state.user) return; // redirection en cours
        toast('Mode hors ligne : données peut-être incomplètes', 'error');
    }

    bindGlobalEvents();
    renderIdentity();
    initSocket();
    route();
    window.addEventListener('hashchange', route);

    const splash = $('#splash');
    splash.style.opacity = '0';
    setTimeout(() => splash.remove(), 400);

    refreshUnread();
}

/** Affiche la photo de profil (ou l'initiale) dans un élément .avatar, en conservant le point "en ligne" */
function setAvatar(el, person) {
    if (!el) return;
    const dot = el.querySelector('.dot');
    const url = person?.avatarUrl;
    if (url) {
        el.innerHTML = `<img src="${esc(url)}" alt="" loading="lazy">`;
        el.classList.add('has-img');
    } else {
        el.textContent = initial(person?.username);
        el.classList.remove('has-img');
    }
    if (dot) el.appendChild(dot);
}

function renderIdentity() {
    const u = state.user || {};
    $$('[data-my-initial]').forEach(el => setAvatar(el, u));
    $$('[data-my-name]').forEach(el => { el.textContent = u.username || ''; });
    setAvatar($('#chatAvatar'), u.partner);
    setAvatar($('#nousPartnerAvatar'), u.partner);
    $('#avatarRemove')?.classList.toggle('hidden', !u.avatarUrl);
}

const partnerName = () => state.user?.partner?.username || 'votre moitié';
const hasPartner = () => !!state.user?.partnerId;

// ==========================================================
// Navigation
// ==========================================================
function route() {
    const [raw, query = ''] = (location.hash || '#home').slice(1).split('?');
    let page = PAGE_ALIASES[raw] || raw;
    if (!PAGES.includes(page)) page = 'home';
    showPage(page);
    // Raccourcis de l'application installée (#journal?new=1, #album?upload=1)
    const params = new URLSearchParams(query);
    if (params.get('new')) openActivityModal();
    if (params.get('upload')) openUploadModal();
    if (query) history.replaceState(null, '', `#${page}`);
}

function navigate(page) {
    if (location.hash === `#${page}`) showPage(page);
    else location.hash = page;
}

function showPage(page) {
    state.page = page;
    $$('.page').forEach(p => p.classList.toggle('hidden', p.dataset.page !== page));
    $$('[data-nav]').forEach(a => a.classList.toggle('active',
        a.dataset.nav === page || (page === 'envies' && a.classList.contains('tab') && a.dataset.nav === 'nous')));
    window.scrollTo({ top: 0 });

    const titles = { home: 'Accueil', journal: 'Journal', album: 'Album photo', envies: 'Nos envies', chat: 'Messages', nous: 'Nous deux', profile: 'Mon profil' };
    document.title = `${titles[page]} · Cosy Diary`;

    ({
        home: loadHome,
        journal: loadJournal,
        album: loadAlbum,
        envies: loadWishes,
        chat: loadChat,
        nous: loadNous,
        profile: renderProfile
    })[page]();
}

function bindGlobalEvents() {
    document.addEventListener('click', (e) => {
        const nav = e.target.closest('[data-nav]');
        if (nav && nav.tagName === 'A') {
            e.preventDefault();
            navigate(nav.dataset.nav);
            return;
        }
        const action = e.target.closest('[data-action]');
        if (!action) return;
        const { action: name, id } = action.dataset;
        const handlers = {
            'new-activity': () => openActivityModal(),
            'edit-activity': () => openActivityModal(Number(id)),
            'delete-activity': () => deleteActivity(Number(id)),
            'toggle-menu': () => {
                const menu = action.nextElementSibling;
                const wasOpen = menu.classList.contains('open');
                $$('.menu.open').forEach(m => m.classList.remove('open'));
                if (!wasOpen) menu.classList.add('open');
            },
            'expand': () => action.classList.toggle('open'),
            'upload-photos': () => openUploadModal(),
            'open-photo': () => openLightboxById(Number(id), action.dataset.scope, Number(action.dataset.activity)),
            'copy-code': copyCode,
            'new-date': () => openDateModal(),
            'edit-date': () => openDateModal(Number(id)),
            'delete-date': () => deleteDate(Number(id)),
            'unlink': unlinkPartner,
            'logout': () => logout(true),
            'load-older': loadOlderMessages,
            'delete-message': () => deleteMessage(Number(id)),
            'toggle-wish': () => toggleWish(Number(id)),
            'edit-wish': () => editWish(Number(id)),
            'delete-wish': () => deleteWish(Number(id)),
            'shortcuts': () => openModal('shortcutsModal')
        };
        handlers[name]?.();
    });

    // Journal
    $('#journalSearch').addEventListener('input', debounce((e) => { state.journal.q = e.target.value; renderJournal(); }, 200));
    $('#journalYear').addEventListener('change', (e) => { state.journal.year = e.target.value; renderJournal(); });
    $('#journalCats').addEventListener('click', (e) => {
        const chip = e.target.closest('[data-cat]');
        if (!chip) return;
        state.journal.cat = state.journal.cat === chip.dataset.cat ? '' : chip.dataset.cat;
        renderJournal();
    });

    // Album
    $('#albumYear').addEventListener('change', (e) => { state.album.year = e.target.value; renderAlbum(); });
    $('#albumSearch').addEventListener('input', debounce((e) => { state.album.q = e.target.value; renderAlbum(); }, 200));
    $('#albumFav').addEventListener('click', () => { state.album.fav = !state.album.fav; renderAlbum(); });
    $$('[data-album-order]').forEach(b => b.addEventListener('click', () => {
        state.album.order = b.dataset.albumOrder;
        $$('[data-album-order]').forEach(x => x.classList.toggle('active', x === b));
        renderAlbum();
    }));

    // Formulaires
    $('#activityForm').addEventListener('submit', saveActivity);
    $('#photoEditForm').addEventListener('submit', savePhotoEdit);
    $('#dateForm').addEventListener('submit', saveDate);
    $('#linkForm').addEventListener('submit', linkPartner);
    $('#profileForm').addEventListener('submit', saveProfile);
    $('#passwordForm').addEventListener('submit', changePassword);
    $('#chatForm').addEventListener('submit', (e) => { e.preventDefault(); sendMessage(); });

    // Thème
    $$('[data-theme-set]').forEach(b => b.addEventListener('click', () => {
        window.CosyTheme?.set(b.dataset.themeSet);
        renderThemeButtons();
    }));

    bindUpload();
    bindLightbox();
    bindChatInput();
    bindWishes();
    bindPWA();
    bindShortcuts();
    bindGlobalDrop();
    bindAvatar();

    // Rafraîchir quand on revient sur l'onglet
    document.addEventListener('visibilitychange', () => {
        const visible = document.visibilityState === 'visible';
        state.socket?.emit('visibility', visible);
        if (visible) {
            refreshUnread();
            if (state.page === 'chat') loadChat(true);
        }
    });
}

// ==========================================================
// Accueil
// ==========================================================
async function loadHome() {
    renderHomeHero();
    try {
        const [stats] = await Promise.all([
            api(`/api/stats?today=${isoDate(today())}`),
            ensureActivities(),
            ensureDates(),
            ensureWishes()
        ]);
        state.stats = stats;
        renderHome();
    } catch (e) {
        toast(e.message, 'error');
    }
}

function renderHomeHero() {
    const u = state.user || {};
    const h = new Date().getHours();
    const hello = h < 5 ? 'Bonne nuit' : h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir';
    $('#heroGreet').textContent = `${hello} ${u.username || ''} ${h >= 18 || h < 5 ? '🌙' : '☀️'}`;

    if (hasPartner()) {
        $('#heroTitle').innerHTML = `${esc(u.username)} <em>&amp;</em> ${esc(partnerName())}`;
    } else {
        $('#heroTitle').textContent = 'Votre journal à deux';
    }

    const start = parseDate(u.coupleStartDate);
    if (start) {
        const days = daysBetween(start, today());
        $('#daysTogether').textContent = days.toLocaleString('fr-FR');
        $('#daysTogetherLbl').textContent = days > 1 ? 'jours ensemble' : 'jour ensemble';
        const { y, m } = duration(start);
        $('#heroText').textContent = y > 0
            ? `Ensemble depuis ${plural(y, 'an')}${m ? ` et ${m} mois` : ''}. Chaque petit moment compte.`
            : `Ensemble depuis le ${fmtDate(u.coupleStartDate)}. Chaque petit moment compte.`;
        $('#heroCounter').classList.remove('hidden');
    } else {
        $('#heroCounter').classList.add('hidden');
        $('#heroText').innerHTML = hasPartner()
            ? 'Indiquez <a href="#profile" data-nav="profile" style="color:#fff;text-decoration:underline">la date de début de votre histoire</a> pour voir vos jours ensemble.'
            : 'Commencez par <a href="#nous" data-nav="nous" style="color:#fff;text-decoration:underline">relier vos deux comptes</a> 💞';
    }
}

function renderHome() {
    const s = state.stats;
    const year = new Date().getFullYear();
    $('#statActivities').textContent = s.activities.toLocaleString('fr-FR');
    $('#statPhotos').textContent = s.photos.toLocaleString('fr-FR');
    $('#statMessages').textContent = s.messages.toLocaleString('fr-FR');
    $('#statYear').textContent = s.activitiesThisYear;
    $('#statYearLbl').textContent = `souvenirs en ${year}`;

    // Objectif
    const goal = state.user?.yearlyGoal || 150;
    const pct = Math.min(100, Math.round((s.activitiesThisYear / goal) * 100));
    $('#goalYear').textContent = year;
    $('#goalFill').style.width = `${pct}%`;
    $('#goalPct').textContent = `${pct}%`;
    const left = goal - s.activitiesThisYear;
    $('#goalText').textContent = left > 0 ? `${s.activitiesThisYear} / ${goal} · encore ${left}` : `${s.activitiesThisYear} / ${goal} · objectif atteint 🎉`;

    // Derniers souvenirs
    const recent = (state.activities || []).slice(0, 3);
    $('#recentActivities').innerHTML = recent.length
        ? `<div class="activity-list" style="grid-template-columns:1fr">${recent.map(activityCard).join('')}</div>`
        : emptyBlock('📖', 'Aucun souvenir pour l\'instant', 'Racontez votre premier moment à deux.', '<button class="btn btn-primary btn-sm" data-action="new-activity">Ajouter un souvenir</button>', true);

    // Dernières photos
    $('#recentPhotos').innerHTML = s.latestPhotos.length
        ? `<div class="photo-strip">${s.latestPhotos.slice(0, 8).map(p => `
            <button data-action="open-photo" data-id="${p.id}" data-scope="latest" aria-label="${esc(p.caption || 'Photo')}">
                <img src="${thumbUrl(p)}" alt="" loading="lazy">
            </button>`).join('')}</div>`
        : emptyBlock('📷', 'Pas encore de photo', 'Ajoutez vos plus beaux clichés.', '<button class="btn btn-primary btn-sm" data-action="upload-photos">Ajouter des photos</button>', true);

    // Ce jour-là
    const mem = s.memories || [];
    $('#memoriesCard').classList.toggle('hidden', mem.length === 0);
    $('#memories').innerHTML = mem.map(m => m.kind === 'photo'
        ? `<button class="memory" data-action="open-photo" data-id="${m.id}" data-scope="memories" style="text-align:left">
               <img src="/uploads/${esc(m.filename)}" alt="" loading="lazy">
               <div><div class="ago">${timeAgoYears(m.date)}</div><div class="t">${esc(m.title || 'Une photo de vous')}</div></div>
           </button>`
        : `<a class="memory" href="#journal" data-nav="journal">
               <span class="m-ic">📖</span>
               <div><div class="ago">${timeAgoYears(m.date)}</div><div class="t">${esc(m.title)}</div>${m.lieu ? `<div class="muted" style="font-size:.8rem">${esc(m.lieu)}</div>` : ''}</div>
           </a>`).join('');

    // Envies
    const open = (state.wishes || []).filter(w => !w.done);
    $('#homeWishes').innerHTML = open.length
        ? open.slice(0, 4).map(w => `<div class="home-wish"><span>${CAT[w.category]?.emoji || '✨'}</span><span style="flex:1">${esc(w.title)}</span></div>`).join('')
            + (open.length > 4 ? `<a href="#envies" data-nav="envies" class="link-btn" style="margin-top:.6rem">+ ${open.length - 4} autre${open.length - 4 > 1 ? 's' : ''}</a>` : '')
        : emptyBlock('✨', 'Aucune envie', 'Notez ce que vous rêvez de faire ensemble.', '<a href="#envies" data-nav="envies" class="btn btn-secondary btn-sm">Ajouter une envie</a>', true);
    renderInstallCard();

    // À venir
    const events = upcomingEvents().slice(0, 4);
    $('#upcomingEvents').innerHTML = events.length
        ? events.map(e => eventRow(e)).join('')
        : emptyBlock('📅', 'Rien de prévu', 'Ajoutez vos anniversaires et dates importantes.', '<a href="#nous" data-nav="nous" class="btn btn-secondary btn-sm">Ajouter une date</a>', true);
}

function emptyBlock(art, title, text, action = '', small = false) {
    return `<div class="empty ${small ? 'small' : ''}"><div class="empty-art">${art}</div><h3>${title}</h3><p>${text}</p>${action}</div>`;
}

// ==========================================================
// Dates importantes / événements
// ==========================================================
async function ensureDates(force = false) {
    if (!state.dates || force) state.dates = await api('/api/dates');
    return state.dates;
}

/** Toutes les dates (automatiques + personnalisées) avec leur prochaine occurrence */
function allEvents() {
    const u = state.user || {};
    const list = [];
    const t = today();

    if (u.coupleStartDate) {
        const next = nextOccurrence(u.coupleStartDate);
        const years = next.getFullYear() - parseDate(u.coupleStartDate).getFullYear();
        list.push({ auto: true, past: false, emoji: '💕', title: years > 0 ? `Nos ${plural(years, 'an')} ensemble` : 'Le début de notre histoire', date: u.coupleStartDate, next });
    }
    if (u.birthday) {
        const next = nextOccurrence(u.birthday);
        list.push({ auto: true, past: false, emoji: '🎂', title: `Anniversaire de ${u.username}`, date: u.birthday, next, age: next.getFullYear() - parseDate(u.birthday).getFullYear() });
    }
    if (u.partner?.birthday) {
        const next = nextOccurrence(dateOnly(u.partner.birthday));
        list.push({ auto: true, past: false, emoji: '🎂', title: `Anniversaire de ${u.partner.username}`, date: dateOnly(u.partner.birthday), next, age: next.getFullYear() - parseDate(dateOnly(u.partner.birthday)).getFullYear() });
    }
    for (const d of state.dates || []) {
        const emoji = d.type === 'birthday' ? '🎂' : d.type === 'anniversary' ? '💕' : '📅';
        const next = d.recurring ? nextOccurrence(d.date) : parseDate(d.date);
        list.push({ ...d, emoji, next, past: next < t });
    }
    return list.sort((a, b) => (a.past - b.past) || (a.past ? b.next - a.next : a.next - b.next));
}

function upcomingEvents() {
    return allEvents().filter(e => !e.past);
}

function eventRow(e, withActions = false) {
    const days = daysBetween(today(), e.next);
    let count;
    if (e.past) count = `<div class="event-count"><span class="u">passé</span></div>`;
    else if (days === 0) count = `<div class="event-count today"><span class="n">Aujourd'hui</span><span class="u">🎉</span></div>`;
    else count = `<div class="event-count"><span class="n">${days}</span><span class="u">jour${days > 1 ? 's' : ''}</span></div>`;

    const sub = e.recurring === false || e.past
        ? fmtDate(e.date)
        : `${fmtDate(e.next, { weekday: 'short', day: 'numeric', month: 'long' })}${e.age ? ` · ${e.age} ans` : ''}`;
    const actions = withActions && !e.auto
        ? `<div class="menu-wrap"><button class="icon-btn" data-action="toggle-menu" aria-label="Options">${icon('more')}</button>
            <div class="menu"><button data-action="edit-date" data-id="${e.id}">${icon('edit', 'ic-sm')}Modifier</button><button class="danger" data-action="delete-date" data-id="${e.id}">${icon('trash', 'ic-sm')}Supprimer</button></div></div>`
        : '';
    return `<div class="event">
        <div class="event-ic">${e.emoji}</div>
        <div class="event-body"><div class="event-title">${esc(e.title)}</div><div class="event-date">${sub}${e.auto && withActions ? ' · <span class="muted">automatique</span>' : ''}</div></div>
        ${count}${actions}
    </div>`;
}

function openDateModal(id) {
    const d = id ? state.dates.find(x => x.id === id) : null;
    $('#dateModalTitle').textContent = d ? 'Modifier la date' : 'Nouvelle date';
    $('#dtId').value = d?.id || '';
    $('#dtTitle').value = d?.title || '';
    $('#dtDate').value = d ? dateOnly(d.date) : '';
    $('#dtType').value = d?.type || 'anniversary';
    $('#dtRecurring').checked = d ? !!d.recurring : true;
    openModal('dateModal');
}

async function saveDate(e) {
    e.preventDefault();
    const id = $('#dtId').value;
    const body = { title: $('#dtTitle').value.trim(), date: $('#dtDate').value, type: $('#dtType').value, recurring: $('#dtRecurring').checked };
    if (!body.title || !body.date) return toast('Intitulé et date requis', 'error');
    try {
        await api(id ? `/api/dates/${id}` : '/api/dates', { method: id ? 'PUT' : 'POST', body });
        closeModal('dateModal');
        toast(id ? 'Date modifiée' : 'Date ajoutée 📅');
        await ensureDates(true);
        renderDates();
    } catch (err) { toast(err.message, 'error'); }
}

async function deleteDate(id) {
    if (!(await confirmDialog({ title: 'Supprimer cette date ?', text: 'Elle disparaîtra de vos rappels.' }))) return;
    try {
        await api(`/api/dates/${id}`, { method: 'DELETE' });
        await ensureDates(true);
        renderDates();
        toast('Date supprimée');
    } catch (err) { toast(err.message, 'error'); }
}

function renderDates() {
    const events = allEvents();
    $('#allDates').innerHTML = events.length
        ? events.map(e => eventRow(e, true)).join('')
        : emptyBlock('📅', 'Aucune date', 'Anniversaires, premier rendez-vous, voyages prévus…', '', true);
}

// ==========================================================
// Journal (activités)
// ==========================================================
async function ensureActivities(force = false) {
    if (!state.activities || force) state.activities = await api('/api/activities');
    return state.activities;
}

async function loadJournal() {
    if (!state.activities) $('#journalList').innerHTML = '<div class="skeleton" style="height:140px"></div>';
    try {
        await ensureActivities(true);
        renderJournal();
    } catch (e) { toast(e.message, 'error'); }
}

function renderJournal() {
    const all = state.activities || [];
    const { q, year, cat } = state.journal;

    // Années disponibles
    const years = [...new Set(all.map(a => dateOnly(a.date).slice(0, 4)))].sort().reverse();
    const sel = $('#journalYear');
    sel.innerHTML = '<option value="">Toutes les années</option>' + years.map(y => `<option ${y === year ? 'selected' : ''}>${y}</option>`).join('');

    // Catégories utilisées
    const used = new Set(all.map(a => a.category).filter(Boolean));
    $('#journalCats').innerHTML = CATEGORIES.filter(c => used.has(c.id))
        .map(c => `<button class="chip ${cat === c.id ? 'active' : ''}" data-cat="${c.id}">${c.emoji} ${c.label}</button>`).join('');

    const needle = q.trim().toLowerCase();
    const list = all.filter(a =>
        (!year || dateOnly(a.date).startsWith(year)) &&
        (!cat || a.category === cat) &&
        (!needle || [a.activite, a.lieu, a.ressenti].some(v => v && v.toLowerCase().includes(needle)))
    );

    $('#journalSub').textContent = all.length
        ? `${plural(all.length, 'souvenir')} partagé${all.length > 1 ? 's' : ''} ensemble`
        : 'Tous les moments partagés ensemble';

    if (!all.length) {
        $('#journalList').innerHTML = `<div class="card">${emptyBlock('📖', 'Votre journal est vierge', 'Un dîner, une balade, un fou rire… notez-le ici.', '<button class="btn btn-primary" data-action="new-activity">Écrire le premier souvenir</button>')}</div>`;
        return;
    }
    if (!list.length) {
        $('#journalList').innerHTML = emptyBlock('🔍', 'Aucun résultat', 'Essayez une autre recherche.');
        return;
    }

    const groups = new Map();
    for (const a of list) {
        const key = dateOnly(a.date).slice(0, 7);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(a);
    }

    $('#journalList').innerHTML = [...groups].map(([key, items]) => `
        <section class="timeline-month">
            <div class="month-head"><h2>${fmtDate(`${key}-01`, { month: 'long', year: 'numeric' })}</h2><span class="count">${plural(items.length, 'souvenir')}</span></div>
            <div class="activity-list">${items.map(activityCard).join('')}</div>
        </section>`).join('');
}

function activityCard(a) {
    const d = parseDate(dateOnly(a.date));
    const c = CAT[a.category];
    const mood = a.mood ? '❤️'.repeat(a.mood) : '';
    const meta = [
        a.heure ? `<span>${icon('clock', 'ic-sm')}${fmtTime(a.heure)}</span>` : '',
        a.lieu ? `<span>${icon('pin', 'ic-sm')}${esc(a.lieu)}</span>` : ''
    ].join('');
    return `<article class="activity" id="activity-${a.id}">
        <div class="activity-day"><span class="d">${d.getDate()}</span><span class="m">${d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')}</span></div>
        <div class="activity-body">
            <div class="activity-top">
                <h3 class="activity-title">${esc(a.activite)}</h3>
                <div class="menu-wrap">
                    <button class="icon-btn" data-action="toggle-menu" aria-label="Options" style="width:32px;height:32px;margin:-4px -6px 0 0">${icon('more', 'ic-sm')}</button>
                    <div class="menu">
                        <button data-action="edit-activity" data-id="${a.id}">${icon('edit', 'ic-sm')}Modifier</button>
                        <button class="danger" data-action="delete-activity" data-id="${a.id}">${icon('trash', 'ic-sm')}Supprimer</button>
                    </div>
                </div>
            </div>
            ${meta ? `<div class="activity-meta">${meta}</div>` : ''}
            ${a.ressenti ? `<p class="activity-text" data-action="expand">${esc(a.ressenti)}</p>` : ''}
            ${a.photos?.length ? `<div class="activity-photos">${a.photos.slice(0, 6).map((ph, i) => `
                <button data-action="open-photo" data-id="${ph.id}" data-scope="activity" data-activity="${a.id}" aria-label="Photo">
                    <img src="${thumbUrl(ph)}" alt="" loading="lazy">${i === 5 && a.photos.length > 6 ? `<span class="more">+${a.photos.length - 5}</span>` : ''}
                </button>`).join('')}</div>` : ''}
            <div class="activity-foot">
                <span>${c ? `<span class="tag">${c.emoji} ${c.label}</span>` : ''} <span class="mood" title="Coup de cœur">${mood}</span></span>
                ${a.author_name ? `<span class="by">par ${esc(a.author_name)}</span>` : ''}
            </div>
        </div>
    </article>`;
}

function renderMoodPicker(value) {
    $('#acMood').innerHTML = [1, 2, 3, 4, 5].map(n =>
        `<button type="button" data-mood="${n}" class="${value >= n ? 'on' : ''}" aria-label="${n} cœur${n > 1 ? 's' : ''}">❤️</button>`).join('');
    $('#acMood').dataset.value = value || '';
}

function renderCatPicker(value) {
    $('#acCats').innerHTML = CATEGORIES.map(c =>
        `<button type="button" class="chip ${value === c.id ? 'active' : ''}" data-cat="${c.id}">${c.emoji} ${c.label}</button>`).join('');
    $('#acCats').dataset.value = value || '';
}

$('#acMood')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mood]');
    if (!b) return;
    const n = Number(b.dataset.mood);
    renderMoodPicker(Number($('#acMood').dataset.value) === n ? 0 : n);
});
$('#acCats')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    renderCatPicker($('#acCats').dataset.value === b.dataset.cat ? '' : b.dataset.cat);
});

function openActivityModal(id) {
    const a = id ? state.activities?.find(x => x.id === id) : null;
    $('#activityModalTitle').textContent = a ? 'Modifier le souvenir' : 'Nouveau souvenir';
    $('#acId').value = a?.id || '';
    $('#acTitle').value = a?.activite || '';
    $('#acDate').value = a ? dateOnly(a.date) : isoDate(today());
    $('#acTime').value = a?.heure ? a.heure.substring(0, 5) : '';
    $('#acPlace').value = a?.lieu || '';
    $('#acText').value = a?.ressenti || '';
    $('#acError').textContent = '';
    renderMoodPicker(a?.mood || 0);
    renderCatPicker(a?.category || '');
    renderActivityPhotos(a);
    openModal('activityModal');
}

function renderActivityPhotos(a) {
    $('#acPhotosField').classList.toggle('hidden', !a);
    if (!a) return;
    $('#acPhotos').innerHTML = (a.photos || []).map(ph => `
        <div class="thumb"><img src="${thumbUrl(ph)}" alt="">
            <button type="button" data-unlink-photo="${ph.id}" aria-label="Retirer du souvenir">${icon('x')}</button></div>`).join('')
        + `<button type="button" class="add" id="acAddPhotos" aria-label="Ajouter des photos">${icon('plus')}</button>`;
}

$('#acPhotos')?.addEventListener('click', async (e) => {
    const id = Number($('#acId').value);
    if (e.target.closest('#acAddPhotos')) {
        closeModal('activityModal');
        openUploadModal({ activityId: id });
        return;
    }
    const un = e.target.closest('[data-unlink-photo]');
    if (!un) return;
    try {
        await api(`/api/photos/${un.dataset.unlinkPhoto}`, { method: 'PUT', body: { activityId: null } });
        const a = state.activities.find(x => x.id === id);
        a.photos = a.photos.filter(p => p.id !== Number(un.dataset.unlinkPhoto));
        renderActivityPhotos(a);
        state.photos = null;
        if (state.page === 'journal') renderJournal();
    } catch (err) { toast(err.message, 'error'); }
});

async function saveActivity(e) {
    e.preventDefault();
    const id = $('#acId').value;
    const body = {
        activite: $('#acTitle').value.trim(),
        date: $('#acDate').value,
        heure: $('#acTime').value || null,
        lieu: $('#acPlace').value.trim() || null,
        ressenti: $('#acText').value.trim() || null,
        mood: Number($('#acMood').dataset.value) || null,
        category: $('#acCats').dataset.value || null
    };
    if (!body.activite || !body.date) {
        $('#acError').textContent = 'Indiquez au moins un titre et une date.';
        return;
    }
    const btn = $('#acSave');
    btn.disabled = true;
    try {
        await api(id ? `/api/activities/${id}` : '/api/activities', { method: id ? 'PUT' : 'POST', body });
        closeModal('activityModal');
        toast(id ? 'Souvenir modifié' : 'Souvenir ajouté 💛');
        await ensureActivities(true);
        state.stats = null;
        if (state.page === 'journal') renderJournal();
        if (state.page === 'home') loadHome();
    } catch (err) {
        $('#acError').textContent = err.message;
    } finally {
        btn.disabled = false;
    }
}

async function deleteActivity(id) {
    const a = state.activities?.find(x => x.id === id);
    if (!(await confirmDialog({ title: 'Supprimer ce souvenir ?', text: `« ${a?.activite || ''} » sera définitivement supprimé.` }))) return;
    try {
        await api(`/api/activities/${id}`, { method: 'DELETE' });
        state.activities = state.activities.filter(x => x.id !== id);
        toast('Souvenir supprimé');
        if (state.page === 'journal') renderJournal();
        if (state.page === 'home') loadHome();
    } catch (err) { toast(err.message, 'error'); }
}

// ==========================================================
// Album photo
// ==========================================================
async function ensurePhotos(force = false) {
    if (!state.photos || force) state.photos = await api('/api/photos');
    return state.photos;
}

async function loadAlbum() {
    if (!state.photos) $('#albumList').innerHTML = '<div class="photo-grid">' + '<div class="skeleton" style="aspect-ratio:1"></div>'.repeat(8) + '</div>';
    try {
        await ensurePhotos(true);
        renderAlbum();
    } catch (e) { toast(e.message, 'error'); }
}

/** Miniature si elle existe (chargement bien plus rapide), sinon la photo originale */
const thumbUrl = (p) => `/uploads/${p.thumb || p.filename}`;

/** Date de classement : la date choisie, sinon la date d'ajout */
const photoDate = (p) => dateOnly(p.display_date || p.taken_at || p.created_at);

function sortedPhotos() {
    const dir = state.album.order === 'asc' ? 1 : -1;
    return [...(state.photos || [])].sort((a, b) => {
        const da = photoDate(a), db = photoDate(b);
        if (da !== db) return da < db ? -dir : dir;
        return (new Date(a.created_at) - new Date(b.created_at)) * dir || (a.id - b.id) * dir;
    });
}

function renderAlbum() {
    const all = state.photos || [];
    const years = [...new Set(all.map(p => photoDate(p).slice(0, 4)))].sort().reverse();
    if (state.album.year && !years.includes(state.album.year)) state.album.year = '';
    $('#albumYear').innerHTML = '<option value="">Toutes les années</option>' + years.map(y => `<option ${y === state.album.year ? 'selected' : ''}>${y}</option>`).join('');
    $('#albumSub').textContent = all.length ? `${plural(all.length, 'photo')} · classées par date` : 'Vos souvenirs en images, dans l\'ordre chronologique';

    if (!all.length) {
        $('#albumList').innerHTML = `<div class="card">${emptyBlock('📷', 'Votre album est vide', 'Ajoutez vos photos : elles se rangeront toutes seules par date.', '<button class="btn btn-primary" data-action="upload-photos">Ajouter des photos</button>')}</div>`;
        return;
    }

    const needle = state.album.q.trim().toLowerCase();
    const favCount = all.filter(p => p.is_favorite).length;
    $('#albumFav').classList.toggle('active', state.album.fav);
    $('#albumFav').setAttribute('aria-pressed', state.album.fav);
    $('#albumFav').lastChild.nodeValue = favCount ? `Favorites · ${favCount}` : 'Favorites';

    const list = sortedPhotos().filter(p =>
        (!state.album.year || photoDate(p).startsWith(state.album.year)) &&
        (!state.album.fav || p.is_favorite) &&
        (!needle || (p.caption || '').toLowerCase().includes(needle)));
    state.lightbox.album = list;

    if (!list.length) {
        $('#albumList').innerHTML = emptyBlock(state.album.fav ? '💛' : '🔍',
            state.album.fav ? 'Aucune photo favorite' : 'Aucune photo trouvée',
            state.album.fav ? 'Touchez le cœur d\'une photo dans la visionneuse pour l\'ajouter ici.' : 'Essayez une autre recherche.');
        return;
    }

    const byYear = new Map();
    for (const p of list) {
        const y = photoDate(p).slice(0, 4);
        const m = photoDate(p).slice(0, 7);
        if (!byYear.has(y)) byYear.set(y, new Map());
        const months = byYear.get(y);
        if (!months.has(m)) months.set(m, []);
        months.get(m).push(p);
    }

    $('#albumList').innerHTML = [...byYear].map(([y, months]) => `
        <section class="album-year">
            <h2>${y}</h2>
            ${[...months].map(([m, photos]) => `
                <div class="album-month">
                    <h3>${fmtDate(`${m}-01`, { month: 'long' })} <span class="count">· ${photos.length}</span></h3>
                    <div class="photo-grid">${photos.map(photoTile).join('')}</div>
                </div>`).join('')}
        </section>`).join('');
}

function photoTile(p) {
    return `<button class="photo" data-action="open-photo" data-id="${p.id}" data-scope="album" aria-label="${esc(p.caption || 'Photo du ' + fmtDate(photoDate(p)))}">
        <img src="${thumbUrl(p)}" alt="" loading="lazy" decoding="async">
        ${p.taken_at ? '' : '<span class="undated" title="Sans date : classée à sa date d\'ajout">?</span>'}
        ${p.is_favorite ? `<span class="fav">${icon('heart')}</span>` : ''}
        <span class="overlay">${p.caption ? `<span class="cap">${esc(p.caption)}</span>` : ''}<span>${fmtDate(photoDate(p), { day: 'numeric', month: 'long', year: 'numeric' })}</span></span>
    </button>`;
}

// ---------- Visionneuse ----------
async function openLightboxById(id, scope, activityId) {
    let list;
    if (scope === 'album' && state.lightbox.album) {
        list = state.lightbox.album;
    } else if (scope === 'activity') {
        try { await ensurePhotos(); } catch (e) { return toast(e.message, 'error'); }
        list = sortedPhotos().filter(p => p.activity_id === activityId).reverse();
    } else {
        try { await ensurePhotos(); } catch (e) { return toast(e.message, 'error'); }
        list = sortedPhotos();
    }
    const index = list.findIndex(p => p.id === id);
    if (index === -1) return;
    state.lightbox.list = list;
    state.lightbox.index = index;
    showLightboxPhoto();
    $('#lightbox').classList.add('open');
    document.body.style.overflow = 'hidden';
}

function showLightboxPhoto() {
    const { list, index } = state.lightbox;
    const p = list[index];
    if (!p) return closeLightbox();
    $('#lbImg').src = `/uploads/${p.filename}`;
    $('#lbImg').alt = p.caption || '';
    $('#lbCaption').textContent = p.caption || '';
    $('#lbDate').textContent = p.taken_at
        ? fmtDate(dateOnly(p.taken_at), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        : `Ajoutée le ${fmtDate(photoDate(p))}${p.author_name ? ` par ${p.author_name}` : ''}`;
    $('#lbCount').textContent = `${index + 1} / ${list.length}`;
    $('#lbFav').setAttribute('aria-pressed', p.is_favorite ? 'true' : 'false');
    $('#lbFav').setAttribute('aria-label', p.is_favorite ? 'Retirer des favorites' : 'Ajouter aux favorites');
    const act = p.activity_id && state.activities?.find(a => a.id === p.activity_id);
    $('#lbActivity').classList.toggle('hidden', !act);
    if (act) {
        $('#lbActivity').innerHTML = `📖 ${esc(act.activite)}`;
        $('#lbActivity').dataset.activity = act.id;
    }
    $('#lbDownload').href = `/uploads/${p.filename}`;
    $('#lbDownload').setAttribute('download', p.original_name || p.filename);
    $('#lbPrev').style.visibility = index > 0 ? 'visible' : 'hidden';
    $('#lbNext').style.visibility = index < list.length - 1 ? 'visible' : 'hidden';
    // Précharger les voisines
    [index - 1, index + 1].forEach(i => { if (list[i]) new Image().src = `/uploads/${list[i].filename}`; });
}

function lightboxStep(delta) {
    const n = state.lightbox.index + delta;
    if (n < 0 || n >= state.lightbox.list.length) return;
    state.lightbox.index = n;
    showLightboxPhoto();
}

function closeLightbox() {
    $('#lightbox').classList.remove('open');
    $('#lbImg').removeAttribute('src');
    if (!$('.modal-backdrop.open')) document.body.style.overflow = '';
}

function bindLightbox() {
    $('#lbClose').addEventListener('click', closeLightbox);
    $('#lbPrev').addEventListener('click', () => lightboxStep(-1));
    $('#lbNext').addEventListener('click', () => lightboxStep(1));
    $('#lbStage').addEventListener('click', (e) => { if (e.target.id === 'lbStage') closeLightbox(); });
    document.addEventListener('keydown', (e) => {
        if (!$('#lightbox.open') || $('.modal-backdrop.open')) return;
        if (e.key === 'ArrowLeft') lightboxStep(-1);
        if (e.key === 'ArrowRight') lightboxStep(1);
        if (e.key.toLowerCase() === 'f' && !e.metaKey && !e.ctrlKey) toggleFavorite();
    });
    let x0 = null;
    $('#lbStage').addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    $('#lbStage').addEventListener('touchend', (e) => {
        if (x0 === null) return;
        const dx = e.changedTouches[0].clientX - x0;
        if (Math.abs(dx) > 50) lightboxStep(dx < 0 ? 1 : -1);
        x0 = null;
    });
    $('#lbEdit').addEventListener('click', async () => {
        const p = state.lightbox.list[state.lightbox.index];
        $('#peId').value = p.id;
        $('#peCaption').value = p.caption || '';
        $('#peDate').value = p.taken_at ? dateOnly(p.taken_at) : '';
        await ensureActivities().catch(() => {});
        fillActivitySelect($('#peActivity'), p.activity_id);
        openModal('photoEditModal');
    });
    $('#lbFav').addEventListener('click', toggleFavorite);
    $('#lbActivity').addEventListener('click', (e) => {
        e.preventDefault();
        const id = Number($('#lbActivity').dataset.activity);
        closeLightbox();
        navigate('journal');
        setTimeout(() => {
            const el = document.getElementById(`activity-${id}`);
            if (!el) return;
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            el.classList.add('highlight');
            setTimeout(() => el.classList.remove('highlight'), 2200);
        }, 450);
    });
    // Partager la photo (applications du téléphone : messages, réseaux…)
    if (navigator.canShare) {
        $('#lbShare').classList.remove('hidden');
        $('#lbShare').addEventListener('click', async () => {
            const p = state.lightbox.list[state.lightbox.index];
            try {
                const blob = await (await fetch(`/uploads/${p.filename}`)).blob();
                const file = new File([blob], p.original_name || p.filename, { type: blob.type });
                if (!navigator.canShare({ files: [file] })) throw new Error('unsupported');
                await navigator.share({ files: [file], title: p.caption || 'Cosy Diary' });
            } catch (err) {
                if (err.name !== 'AbortError') toast('Partage impossible sur cet appareil', 'error');
            }
        });
    }
    $('#lbDelete').addEventListener('click', async () => {
        const p = state.lightbox.list[state.lightbox.index];
        if (!(await confirmDialog({ title: 'Supprimer cette photo ?', text: 'Elle sera supprimée de l\'album pour vous deux.' }))) return;
        try {
            await api(`/api/photos/${p.id}`, { method: 'DELETE' });
            state.photos = state.photos.filter(x => x.id !== p.id);
            state.lightbox.list = state.lightbox.list.filter(x => x.id !== p.id);
            if (state.lightbox.index >= state.lightbox.list.length) state.lightbox.index--;
            state.stats = null;
            toast('Photo supprimée');
            if (state.page === 'album') renderAlbum();
            if (state.page === 'home') loadHome();
            showLightboxPhoto();
        } catch (err) { toast(err.message, 'error'); }
    });
}

function fillActivitySelect(select, selected) {
    select.innerHTML = '<option value="">— Aucun —</option>' + (state.activities || []).map(a =>
        `<option value="${a.id}" ${a.id === selected ? 'selected' : ''}>${esc(a.activite)} · ${fmtDate(dateOnly(a.date), { day: 'numeric', month: 'short', year: 'numeric' })}</option>`).join('');
}

function updateLocalPhoto(id, fields) {
    for (const list of [state.photos || [], state.lightbox.list, state.lightbox.album || []]) {
        const p = list.find(x => x.id === id);
        if (p) Object.assign(p, fields);
    }
}

async function toggleFavorite() {
    const p = state.lightbox.list[state.lightbox.index];
    if (!p) return;
    const next = !p.is_favorite;
    updateLocalPhoto(p.id, { is_favorite: next ? 1 : 0 });
    showLightboxPhoto();
    try {
        await api(`/api/photos/${p.id}`, { method: 'PUT', body: { isFavorite: next } });
        if (next) toast('Ajoutée aux favorites 💛');
        if (state.page === 'album') renderAlbum();
    } catch (err) {
        updateLocalPhoto(p.id, { is_favorite: next ? 0 : 1 });
        showLightboxPhoto();
        toast(err.message, 'error');
    }
}

async function savePhotoEdit(e) {
    e.preventDefault();
    const id = Number($('#peId').value);
    const body = { caption: $('#peCaption').value.trim(), takenAt: $('#peDate').value || null, activityId: Number($('#peActivity').value) || null };
    try {
        const res = await api(`/api/photos/${id}`, { method: 'PUT', body });
        for (const list of [state.photos || [], state.lightbox.list]) {
            const p = list.find(x => x.id === id);
            if (p) {
                p.caption = res.caption;
                p.taken_at = res.taken_at;
                p.activity_id = res.activity_id;
                p.display_date = res.taken_at || dateOnly(p.created_at);
            }
        }
        closeModal('photoEditModal');
        toast('Photo mise à jour');
        state.activities = null;
        ensureActivities().then(() => { showLightboxPhoto(); if (state.page === 'journal') renderJournal(); }).catch(() => {});
        showLightboxPhoto();
        if (state.page === 'album') renderAlbum();
    } catch (err) { toast(err.message, 'error'); }
}

// ---------- Envoi de photos ----------
async function openUploadModal(opts = {}) {
    if (!state.uploading) {
        state.uploadActivityId = opts.activityId || null;
        state.uploads.forEach(u => URL.revokeObjectURL(u.preview));
        state.uploads = [];
        renderUploads();
        $('#uploadError').textContent = '';
        $('#uploadProgress').classList.add('hidden');
    }
    openModal('uploadModal');
    await ensureActivities().catch(() => {});
    fillActivitySelect($('#uploadActivity'), state.uploadActivityId);
    $('#uploadActivityField').classList.toggle('hidden', !(state.activities || []).length);
}

function bindUpload() {
    const input = $('#photoInput');
    const zone = $('#dropzone');
    input.addEventListener('change', () => { addUploadFiles(input.files); input.value = ''; });
    ['dragenter', 'dragover'].forEach(ev => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('drag'); }));
    ['dragleave', 'drop'].forEach(ev => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('drag'); }));
    zone.addEventListener('drop', (e) => addUploadFiles(e.dataTransfer.files));

    $('#uploadList').addEventListener('input', (e) => {
        const item = e.target.closest('[data-upload]');
        if (!item) return;
        const u = state.uploads[Number(item.dataset.upload)];
        if (e.target.name === 'caption') u.caption = e.target.value;
        if (e.target.name === 'date') { u.date = e.target.value; u.exif = false; item.querySelector('.exif')?.remove(); }
    });
    $('#uploadList').addEventListener('click', (e) => {
        const rm = e.target.closest('[data-remove]');
        if (!rm || state.uploading) return;
        const i = Number(rm.dataset.remove);
        URL.revokeObjectURL(state.uploads[i].preview);
        state.uploads.splice(i, 1);
        renderUploads();
    });
    $('#bulkApply').addEventListener('click', () => {
        const v = $('#bulkDate').value;
        state.uploads.forEach(u => { u.date = v; u.exif = false; });
        renderUploads();
    });
    $('#uploadSend').addEventListener('click', sendUploads);
}

async function addUploadFiles(fileList) {
    const files = Array.from(fileList || []).filter(f => /^image\//.test(f.type));
    const rejected = (fileList?.length || 0) - files.length;
    if (rejected) toast(`${rejected} fichier(s) ignoré(s) : ce ne sont pas des images`, 'error');
    for (const file of files) {
        if (state.uploads.length >= 30) { toast('30 photos maximum à la fois', 'error'); break; }
        const u = { file, preview: URL.createObjectURL(file), caption: '', date: '', exif: false };
        state.uploads.push(u);
        const exifDate = await window.CosyExif?.readDate(file);
        if (exifDate && !u.date) { u.date = exifDate; u.exif = true; }
    }
    renderUploads();
}

function renderUploads() {
    const ups = state.uploads;
    $('#uploadBulk').classList.toggle('hidden', ups.length < 2);
    $('#uploadSend').disabled = ups.length === 0 || state.uploading;
    $('#uploadSend').textContent = ups.length ? `Envoyer ${ups.length > 1 ? `les ${ups.length} photos` : 'la photo'}` : 'Envoyer';
    $('#uploadList').innerHTML = ups.map((u, i) => `
        <div class="upload-item" data-upload="${i}">
            <img src="${u.preview}" alt="">
            <div class="fields">
                <input class="input" name="caption" placeholder="Légende (facultatif)" maxlength="1000" value="${esc(u.caption)}" aria-label="Légende">
                <input class="input" type="date" name="date" value="${esc(u.date)}" aria-label="Date de la photo (facultatif)" max="${isoDate(today())}">
                ${u.exif ? '<span class="exif">✓ Date lue dans la photo</span>' : ''}
            </div>
            <button type="button" class="icon-btn" data-remove="${i}" aria-label="Retirer">${icon('x', 'ic-sm')}</button>
        </div>`).join('');
}

/** Réduit les très grosses photos (> 2,5 Mo) à 2560 px max — qualité largement suffisante, envoi bien plus rapide */
async function prepareFile(file) {
    if (!/^image\/(jpeg|webp)$/.test(file.type) || file.size < 2.5 * 1024 * 1024 || !window.createImageBitmap) return file;
    try {
        const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
        const max = 2560;
        const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
        if (scale === 1 && file.size < 6 * 1024 * 1024) return file;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bmp.width * scale);
        canvas.height = Math.round(bmp.height * scale);
        canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
        bmp.close?.();
        const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.88));
        if (!blob || blob.size >= file.size) return file;
        return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch (e) {
        return file;
    }
}

function uploadOne(file, meta, onProgress) {
    return new Promise((resolve, reject) => {
        const fd = new FormData();
        fd.append('photos', file);
        fd.append('meta', JSON.stringify([meta]));
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/photos');
        xhr.setRequestHeader('Authorization', `Bearer ${state.token}`);
        xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
        xhr.onload = () => {
            let data = null;
            try { data = JSON.parse(xhr.responseText); } catch (e) { /* ignore */ }
            if (xhr.status >= 200 && xhr.status < 300) resolve(data);
            else if (xhr.status === 401) { logout(false); reject(new Error('Session expirée')); }
            else if (xhr.status === 413) reject(new Error('Photo trop lourde pour le serveur'));
            else reject(new Error(data?.error || 'Erreur lors de l\'envoi'));
        };
        xhr.onerror = () => reject(new Error('Connexion interrompue'));
        xhr.send(fd);
    });
}

async function sendUploads() {
    if (!state.uploads.length || state.uploading) return;
    state.uploading = true;
    $('#uploadSend').disabled = true;
    $('#uploadError').textContent = '';
    const bar = $('#uploadProgress');
    bar.classList.remove('hidden');
    const total = state.uploads.length;
    const failed = [];
    let done = 0;

    for (const u of [...state.uploads]) {
        try {
            const file = await prepareFile(u.file);
            const activityId = Number($('#uploadActivity').value) || null;
            await uploadOne(file, { caption: u.caption.trim(), takenAt: u.date || null, activityId }, (p) => {
                bar.firstElementChild.style.width = `${((done + p) / total) * 100}%`;
            });
            URL.revokeObjectURL(u.preview);
            state.uploads.splice(state.uploads.indexOf(u), 1);
        } catch (err) {
            failed.push(`${u.file.name} : ${err.message}`);
        }
        done++;
        bar.firstElementChild.style.width = `${(done / total) * 100}%`;
    }

    state.uploading = false;
    renderUploads();
    state.stats = null;
    await ensurePhotos(true).catch(() => {});
    if (state.page === 'album') renderAlbum();
    if (state.page === 'home') loadHome();

    const ok = total - failed.length;
    if (failed.length) {
        $('#uploadError').innerHTML = failed.map(esc).join('<br>');
        if (ok) toast(`${plural(ok, 'photo ajoutée', 'photos ajoutées')}, ${failed.length} en erreur`, 'error');
    } else {
        closeModal('uploadModal');
        bar.classList.add('hidden');
        bar.firstElementChild.style.width = '0';
        toast(ok > 1 ? `${ok} photos ajoutées 📸` : 'Photo ajoutée 📸');
        if (Number($('#uploadActivity').value)) {
            await ensureActivities(true).catch(() => {});
            if (state.page === 'journal') renderJournal(); else navigate('journal');
        } else if (state.page !== 'album') {
            navigate('album');
        }
    }
}

// ==========================================================
// Messages
// ==========================================================
function initSocket() {
    if (!window.io || state.socket) return;
    const socket = window.io({ transports: ['websocket', 'polling'], reconnectionDelayMax: 8000 });
    state.socket = socket;

    socket.on('connect', () => socket.emit('authenticate', state.token));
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
            profile: []
        }[d.type] || [];
        deps.forEach(k => { state[k] = null; });
        if (d.type === 'profile') { refreshMe(); return; }
        if (d.by !== state.user?.id && d.type === 'photos' && state.page !== 'album') {
            toast(`📸 ${d.byName} a mis à jour l'album`);
        }
        refreshCurrentPage();
    });
}

const refreshCurrentPage = debounce(() => {
    if ($('.modal-backdrop.open') || $('#lightbox.open')) return; // ne pas perturber une saisie
    if (['home', 'journal', 'album', 'envies', 'nous'].includes(state.page)) showPage(state.page);
}, 400);

async function refreshMe() {
    try {
        saveSession(await api('/api/auth/me'));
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
            ${del}<div class="bubble">${linkify(esc(m.content))}</div><span class="time">${m.pending ? 'Envoi…' : time + seen}</span></div>`;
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

// ==========================================================
// Nous deux
// ==========================================================
async function loadNous() {
    const linked = hasPartner();
    $('#linkCard').classList.toggle('hidden', linked);
    $('#coupleView').classList.toggle('hidden', !linked);

    if (!linked) {
        $('#myCode').textContent = state.user?.coupleCode || '········';
        return;
    }

    const u = state.user;
    const p = u.partner || {};
    $('#nousPartnerName').textContent = p.username || '';
    $('#nousPartnerAvatar').firstChild.nodeValue = initial(p.username);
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

async function linkPartner(e) {
    e.preventDefault();
    const code = $('#linkCode').value.trim().toUpperCase();
    $('#linkError').textContent = '';
    if (!code) { $('#linkError').textContent = 'Entrez le code de votre partenaire.'; return; }
    try {
        saveSession(await api('/api/auth/link-partner', { method: 'POST', body: { coupleCode: code } }));
        state.activities = state.photos = state.dates = state.stats = null;
        toast('💞 Vous êtes maintenant liés !');
        $('#linkCode').value = '';
        state.socket?.emit('authenticate', state.token);
        renderIdentity();
        loadNous();
    } catch (err) {
        $('#linkError').textContent = err.message;
    }
}

async function copyCode() {
    const code = state.user?.coupleCode;
    if (!code) return;
    try {
        await navigator.clipboard.writeText(code);
    } catch (e) {
        const ta = Object.assign(document.createElement('textarea'), { value: code });
        ta.style.cssText = 'position:fixed;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
    }
    toast('Code copié !');
}

async function unlinkPartner() {
    const ok = await confirmDialog({
        title: 'Délier vos comptes ?',
        text: `Vous ne partagerez plus votre journal avec ${partnerName()}. Les souvenirs restent dans le compte commun : en vous reliant avec le même code, vous les retrouverez.`,
        ok: 'Délier'
    });
    if (!ok) return;
    try {
        saveSession(await api('/api/auth/unlink-partner', { method: 'POST' }));
        state.activities = state.photos = state.dates = state.stats = null;
        state.messages = [];
        toast('Comptes déliés');
        renderIdentity();
        renderProfile();
    } catch (err) { toast(err.message, 'error'); }
}

// ==========================================================
// Profil
// ==========================================================
function renderProfile() {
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
        yearlyGoal: Number($('#pfGoal').value) || 150
    };
    $('#profileError').textContent = '';
    try {
        saveSession(await api('/api/auth/profile', { method: 'PUT', body }));
        renderIdentity();
        toast('Profil enregistré');
    } catch (err) {
        $('#profileError').textContent = err.message;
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
        await api('/api/auth/change-password', { method: 'POST', body: { currentPassword: cur, newPassword: next } });
        e.target.reset();
        $('#pwUser').value = state.user?.email || '';
        toast('Mot de passe modifié 🔒');
    } catch (err) {
        $('#pwError').textContent = err.message;
    }
}


// ==========================================================
// Nos envies
// ==========================================================
async function ensureWishes(force = false) {
    if (!state.wishes || force) state.wishes = await api('/api/wishes');
    return state.wishes;
}

async function loadWishes() {
    if (!state.wishes) $('#wishList').innerHTML = '<div class="skeleton" style="height:120px"></div>';
    try {
        await ensureWishes(true);
        renderWishes();
    } catch (e) { toast(e.message, 'error'); }
}

function wishRow(w) {
    const c = CAT[w.category];
    const meta = [
        c ? `<span>${c.emoji} ${c.label}</span>` : '',
        w.done && w.done_at ? `<span>réalisée le ${fmtDate(dateOnly(w.done_at))}</span>` : (w.author_name ? `<span>idée de ${esc(w.author_name)}</span>` : ''),
        w.done && w.activity_id ? `<a href="#journal" data-nav="journal">voir le souvenir</a>` : ''
    ].filter(Boolean).join('');
    return `<div class="wish ${w.done ? 'done' : ''}">
        <button class="wish-check" data-action="toggle-wish" data-id="${w.id}" aria-label="${w.done ? 'Marquer comme à faire' : 'Marquer comme réalisée'}">${icon('check', 'ic-sm')}</button>
        <div class="wish-body">
            <div class="wish-title">${esc(w.title)}</div>
            ${meta ? `<div class="wish-meta">${meta}</div>` : ''}
        </div>
        <div class="menu-wrap">
            <button class="icon-btn" data-action="toggle-menu" aria-label="Options">${icon('more', 'ic-sm')}</button>
            <div class="menu">
                ${w.done ? '' : `<button data-action="edit-wish" data-id="${w.id}">${icon('edit', 'ic-sm')}Modifier</button>`}
                <button class="danger" data-action="delete-wish" data-id="${w.id}">${icon('trash', 'ic-sm')}Supprimer</button>
            </div>
        </div>
    </div>`;
}

function renderWishes() {
    const all = state.wishes || [];
    const todo = all.filter(w => !w.done);
    const done = all.filter(w => w.done);
    $('#wishesSub').textContent = all.length
        ? `${plural(todo.length, 'envie')} à vivre · ${plural(done.length, 'réalisée', 'réalisées')}`
        : 'Voyages, restos, expériences… notre liste de choses à vivre à deux.';
    if (!all.length) {
        $('#wishList').innerHTML = `<div class="card">${emptyBlock('✨', 'Votre liste est vide', 'Un voyage, un resto, une expérience… notez vos rêves à deux, puis cochez-les quand vous les vivez !')}</div>`;
        return;
    }
    $('#wishList').innerHTML = `
        <section class="wish-section"><h2>À vivre <span class="count">${todo.length}</span></h2>
            <div class="wish-list">${todo.length ? todo.map(wishRow).join('') : '<p class="muted">Tout est réalisé, bravo ! 🎉</p>'}</div></section>
        ${done.length ? `<section class="wish-section"><h2>Réalisées <span class="count">${done.length}</span></h2>
            <div class="wish-list">${done.map(wishRow).join('')}</div></section>` : ''}`;
}

function bindWishes() {
    $('#wishCat').innerHTML = '<option value="">Catégorie</option>' + CATEGORIES.map(c => `<option value="${c.id}">${c.emoji} ${c.label}</option>`).join('');
    $('#wishForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const title = $('#wishTitle').value.trim();
        if (!title) return $('#wishTitle').focus();
        const body = { title, category: $('#wishCat').value || null };
        const editing = state.editingWish;
        try {
            await api(editing ? `/api/wishes/${editing}` : '/api/wishes', { method: editing ? 'PUT' : 'POST', body });
            $('#wishTitle').value = '';
            $('#wishCat').value = '';
            setWishEditing(null);
            toast(editing ? 'Envie modifiée' : 'Envie ajoutée ✨');
            await ensureWishes(true);
            renderWishes();
        } catch (err) { toast(err.message, 'error'); }
    });
    $('#wishDoneForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const id = Number($('#wdId').value);
        try {
            await api(`/api/wishes/${id}/complete`, { method: 'POST', body: { date: $('#wdDate').value, createActivity: $('#wdCreate').checked } });
            closeModal('wishDoneModal');
            toast($('#wdCreate').checked ? 'Bravo ! Le souvenir est ajouté au journal 🎉' : 'Bravo ! 🎉');
            state.activities = state.stats = null;
            await ensureWishes(true);
            renderWishes();
        } catch (err) { toast(err.message, 'error'); }
    });
}

function setWishEditing(id) {
    state.editingWish = id;
    $('#wishForm button[type=submit]').innerHTML = id ? `${icon('check', 'ic-sm')}Enregistrer` : `${icon('plus', 'ic-sm')}Ajouter`;
}

function editWish(id) {
    const w = state.wishes.find(x => x.id === id);
    if (!w) return;
    $('#wishTitle').value = w.title;
    $('#wishCat').value = w.category || '';
    setWishEditing(id);
    $('#wishTitle').focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function toggleWish(id) {
    const w = state.wishes.find(x => x.id === id);
    if (!w) return;
    if (!w.done) {
        $('#wdId').value = id;
        $('#wdTitle').textContent = `« ${w.title} »`;
        $('#wdDate').value = isoDate(today());
        $('#wdCreate').checked = true;
        openModal('wishDoneModal');
        return;
    }
    try {
        await api(`/api/wishes/${id}`, { method: 'PUT', body: { done: false } });
        await ensureWishes(true);
        renderWishes();
    } catch (err) { toast(err.message, 'error'); }
}

async function deleteWish(id) {
    const w = state.wishes.find(x => x.id === id);
    if (!(await confirmDialog({ title: 'Supprimer cette envie ?', text: `« ${w?.title || ''} »${w?.activity_id ? ' (le souvenir du journal est conservé)' : ''}` }))) return;
    try {
        await api(`/api/wishes/${id}`, { method: 'DELETE' });
        state.wishes = state.wishes.filter(x => x.id !== id);
        renderWishes();
    } catch (err) { toast(err.message, 'error'); }
}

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
        $('#installRowHint').textContent = 'Application installée ✓';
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
        if (ok) toast('Cosy Diary est installée 💛');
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
    window.addEventListener('online', () => { setOffline(); toast('De retour en ligne ✨'); refreshCurrentPage(); });
    window.addEventListener('offline', setOffline);
    setOffline();

    $('#pushToggle').addEventListener('change', (e) => (e.target.checked ? enablePush() : disablePush()));
    $('#pushTest').addEventListener('click', async () => {
        try {
            await api('/api/push/test', { method: 'POST' });
            toast('Notification envoyée 🔔');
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
        toast('Notifications activées 🔔');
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
    $('#avatarInput2').addEventListener('change', onPick);
    $('#avatarRemove').addEventListener('click', async () => {
        try {
            saveSession(await api('/api/auth/avatar', { method: 'DELETE' }));
            renderIdentity();
            toast('Photo retirée');
        } catch (err) { toast(err.message, 'error'); }
    });
}

// ==========================================================
// Ordinateur : raccourcis clavier et glisser-déposer
// ==========================================================
function bindShortcuts() {
    document.addEventListener('keydown', (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const tag = (e.target.tagName || '').toLowerCase();
        if (['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable) return;
        if ($('.modal-backdrop.open') || $('#lightbox.open')) return;
        const key = e.key;
        const pages = ['home', 'journal', 'album', 'envies', 'chat', 'nous', 'profile'];
        if (/^[1-7]$/.test(key)) { navigate(pages[Number(key) - 1]); e.preventDefault(); return; }
        const k = key.toLowerCase();
        if (k === 'n') { e.preventDefault(); openActivityModal(); }
        else if (k === 'p') { e.preventDefault(); openUploadModal(); }
        else if (k === 'e') { e.preventDefault(); navigate('envies'); setTimeout(() => $('#wishTitle').focus(), 80); }
        else if (key === '?') { e.preventDefault(); openModal('shortcutsModal'); }
        else if (key === '/') {
            const target = state.page === 'album' ? '#albumSearch' : state.page === 'journal' ? '#journalSearch' : null;
            e.preventDefault();
            if (!target) navigate('journal');
            setTimeout(() => $(target || '#journalSearch').focus(), 80);
        }
    });
}

function bindGlobalDrop() {
    const overlay = $('#dropOverlay');
    let depth = 0;
    const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
    const uploadOpen = () => $('#uploadModal').classList.contains('open');
    window.addEventListener('dragenter', (e) => {
        if (!hasFiles(e) || uploadOpen()) return;
        depth++;
        overlay.classList.remove('hidden');
    });
    window.addEventListener('dragleave', () => {
        depth = Math.max(0, depth - 1);
        if (!depth) overlay.classList.add('hidden');
    });
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', async (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth = 0;
        overlay.classList.add('hidden');
        if (uploadOpen()) return; // la zone de la fenêtre s'en charge
        const files = e.dataTransfer.files;
        await openUploadModal();
        addUploadFiles(files);
    });
}
