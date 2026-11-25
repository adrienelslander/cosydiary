/* Cosy Diary — application (v4.2)
 * Les modules de public/js/app/ sont des scripts classiques chargés dans l'ordre :
 * ils partagent la même portée globale. Celui-ci : état, utilitaires, API, fenêtres, démarrage et navigation */
'use strict';


const state = {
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
    album: { year: '', order: 'desc', q: '', fav: false, undated: false },
    lightbox: { list: [], index: 0 },
    uploads: [],
    uploading: false,
    uploadActivityId: null,
    wishes: null,
    editingWish: null
};

const PAGES = ['home', 'journal', 'album', 'envies', 'films', 'chat', 'nous', 'profile', 'trash'];
const PAGE_ALIASES = { dashboard: 'home', activities: 'journal', photos: 'album', partner: 'nous' };
/** Onglets regroupés : chaque onglet du bas rouvre la dernière sous-page consultée */
const PAGE_GROUPS = { souvenirs: ['journal', 'album'], envies: ['envies', 'films'] };
const groupOf = (page) => Object.keys(PAGE_GROUPS).find(g => PAGE_GROUPS[g].includes(page)) || null;
function rememberSubpage(page) {
    const g = groupOf(page);
    if (g) { try { localStorage.setItem(`cosy-subpage:${g}`, page); } catch (e) { /* stockage indisponible */ } }
    $$('[data-group]').forEach(tab => {
        let sub = null;
        try { sub = localStorage.getItem(`cosy-subpage:${tab.dataset.group}`); } catch (e) { /* stockage indisponible */ }
        if (!PAGE_GROUPS[tab.dataset.group].includes(sub)) sub = PAGE_GROUPS[tab.dataset.group][0];
        tab.dataset.nav = sub;
        tab.setAttribute('href', `#${sub}`);
    });
}

const CATEGORIES = [
    { id: 'sortie', label: 'Sortie', icon: 'ticket' },
    { id: 'restaurant', label: 'Resto', icon: 'utensils' },
    { id: 'voyage', label: 'Voyage', icon: 'plane' },
    { id: 'maison', label: 'Cocooning', icon: 'home' },
    { id: 'culture', label: 'Culture', icon: 'palette' },
    { id: 'sport', label: 'Sport', icon: 'bike' },
    { id: 'nature', label: 'Nature', icon: 'leaf' },
    { id: 'fete', label: 'Fête', icon: 'party' },
    { id: 'autre', label: 'Autre', icon: 'sparkle' }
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

const icon = (name, cls = '') => `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

/** Libellé d'une catégorie : icône + texte (jamais d'émoji) */
const catLabel = (c) => (c ? `${icon(c.icon, 'ic-sm')}<span>${c.label}</span>` : '');

/** Coup de cœur : n cœurs pleins (icônes) */
const moodHearts = (n) => (n ? `<span class="mood" role="img" title="Coup de cœur : ${n}/5" aria-label="Coup de cœur : ${n} sur 5">${icon('heart-fill', 'ic-xs').repeat(n)}</span>` : '');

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
async function api(path, { method = 'GET', body, headers = {}, quiet401 = false } = {}) {
    // La session est portée par un cookie httpOnly (jamais lisible par le JavaScript)
    const opts = { method, headers: { ...headers }, credentials: 'same-origin' };
    if (state.socket?.id) opts.headers['X-Socket-Id'] = state.socket.id;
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
        if (!quiet401) logout(false);
        throw Object.assign(new Error('Session expirée'), { status: 401 });
    }
    if (res.status === 204) return null;

    let data = null;
    try { data = await res.json(); } catch (e) { /* réponse vide */ }
    if (!res.ok) {
        if (res.status === 413) throw new Error('Fichier trop lourd pour le serveur.');
        throw Object.assign(new Error(data?.error || 'Une erreur est survenue.'), { status: res.status, data });
    }
    return data;
}

function saveSession(data) {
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
    if (!callApi) window.CosyPWA?.clearData();
    state.socket?.disconnect();
    window.location.href = callApi ? '/welcome.html' : '/login.html?expired=1';
}

// ==========================================================
// Toasts, modales, confirmation
// ==========================================================
/**
 * Retours discrets :
 *  - réussite : une petite coche qui se dessine puis s'efface ;
 *  - réussite annulable : la coche et un petit bouton (« Annuler ») ;
 *  - erreur : une courte pastille avec le message (il faut savoir ce qui a échoué) ;
 *  - conseil (« hint ») : une courte pastille neutre (rien n'a été fait, il faut savoir pourquoi) ;
 *  - info (« info ») : rien à l'écran, seulement annoncé aux lecteurs d'écran.
 * Le texte complet est toujours annoncé par VoiceOver / TalkBack.
 */
function toast(message, type = 'success', action = null) {
    const box = $('#toasts');
    const say = document.createElement('span');
    say.className = 'sr-only';
    say.textContent = message;
    box.appendChild(say);
    setTimeout(() => say.remove(), 4000);
    if (type === 'info') return;

    const el = document.createElement('div');
    const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 300); };
    if (type === 'error' || type === 'hint') {
        el.className = `toast ${type}`;
        el.setAttribute('aria-hidden', 'true');
        el.innerHTML = `${type === 'error' ? icon('alert', 'ic-sm') : ''}<span></span>`;
        el.querySelector('span').textContent = message;
    } else {
        // Une seule coche à la fois : on remplace la précédente
        $$('.toast.tick', box).forEach(t => t.remove());
        el.className = 'toast tick';
        el.setAttribute('aria-hidden', 'true');
        el.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
    }
    if (action) {
        const btn = document.createElement('button');
        btn.className = 'toast-action';
        btn.type = 'button';
        btn.textContent = action.label;
        btn.setAttribute('aria-label', `${action.label} : ${message}`);
        btn.addEventListener('click', () => { close(); action.onClick(); });
        el.removeAttribute('aria-hidden');
        el.appendChild(btn);
        el.classList.add('with-action');
    }
    box.appendChild(el);
    setTimeout(close, action ? 6000 : type === 'error' || type === 'hint' ? 3800 : 1300);
}

/** Toast « Placé dans la corbeille » avec un bouton Annuler */
function trashedToast(label, type, id, after) {
    toast(`${label} — dans la corbeille`, 'success', {
        label: 'Annuler',
        onClick: async () => {
            try {
                await api(`/api/trash/${type}/${id}/restore`, { method: 'POST' });
                toast('Restauré');
                after?.();
            } catch (err) { toast(err.message, 'error'); }
        }
    });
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
        if (state.pendingRefresh) refreshCurrentPage();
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

// Cartes cliquables accessibles au clavier (Entrée / Espace)
document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('article[data-action]')) {
        e.preventDefault();
        e.target.click();
    }
});

// Photo introuvable : un emplacement neutre plutôt qu'une icône cassée
document.addEventListener('error', (e) => {
    if (e.target.tagName === 'IMG' && !e.target.classList.contains('img-broken')) {
        e.target.classList.add('img-broken');
        e.target.closest('.photo, .photo-strip button, .activity-photos button, .memory, .av-photos button')?.classList.add('is-broken');
    }
}, true);

async function init() {
    if (window.COSY_GATE) return; // téléphone, navigateur : écran « Installez l'application »
    try { state.user = JSON.parse(localStorage.getItem('user') || 'null'); } catch (e) { state.user = null; }
    // Ancien jeton conservé dans le navigateur (versions précédentes) : échangé une fois
    // contre le cookie sécurisé, puis effacé.
    const legacy = localStorage.getItem('token');
    try {
        const headers = legacy ? { Authorization: `Bearer ${legacy}` } : {};
        saveSession(await api('/api/auth/me', { headers, quiet401: true }));
        localStorage.removeItem('token');
    } catch (e) {
        if (e.status === 401 || !state.user) {
            localStorage.removeItem('token');
            localStorage.removeItem('user');
            window.location.replace('/welcome.html');
            return;
        }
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
    $('#tourReplay')?.addEventListener('click', startTour);
    renderOutboxBanner();
    setTimeout(flushOutbox, 1500); // éléments écrits hors ligne lors d'une session précédente
    setTimeout(maybeOfferTour, 1200); // première ouverture : proposer la visite guidée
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
    rememberSubpage(page);
    $$('.page').forEach(p => p.classList.toggle('hidden', p.dataset.page !== page));
    $$('[data-nav]').forEach(a => {
        // Onglet regroupé (Souvenirs, Envies) : actif sur chacune de ses sous-pages
        const group = a.dataset.group;
        const on = !a.classList.contains('brand') && (group ? PAGE_GROUPS[group].includes(page) : a.dataset.nav === page);
        a.classList.toggle('active', on);
        if (on) a.setAttribute('aria-current', 'page');
        else a.removeAttribute('aria-current');
    });
    if (typeof placeTabBlob === 'function') placeTabBlob();
    window.scrollTo({ top: 0 });

    // Bouton d'action principal (mobile)
    const fab = { journal: ['new-activity', 'Nouveau souvenir'], album: ['upload-photos', 'Ajouter des photos'], envies: ['focus-wish', 'Nouvelle envie'], films: ['focus-film', 'Ajouter un film'] }[page];
    $('#fab').classList.toggle('hidden', !fab);
    if (fab) {
        $('#fab').dataset.action = fab[0];
        $('#fab').setAttribute('aria-label', fab[1]);
        $('#fab').title = fab[1];
    }

    const titles = { home: 'Accueil', journal: 'Journal', album: 'Album photo', envies: 'Nos envies', films: 'Nos films', chat: 'Messages', nous: 'Nous deux', profile: 'Mon profil', trash: 'Corbeille' };
    document.title = `${titles[page]} · Cosy Diary`;

    ({
        home: loadHome,
        journal: loadJournal,
        album: loadAlbum,
        envies: loadWishes,
        films: loadFilms,
        chat: loadChat,
        nous: loadNous,
        profile: renderProfile,
        trash: loadTrash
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
            'open-activity': () => openActivityView(Number(id)),
            'expand-msg': () => { action.parentElement.querySelector('.bubble')?.classList.remove('clamp'); action.remove(); },
            'more-dates': () => { state.datesExpanded = !state.datesExpanded; renderDates(); },
            'focus-wish': () => { window.scrollTo({ top: 0, behavior: 'smooth' }); setTimeout(() => $('#wishTitle').focus(), 250); },
            'focus-film': () => { window.scrollTo({ top: 0, behavior: 'smooth' }); setTimeout(() => $('#filmTitle').focus(), 250); },
            'upload-photos': () => openUploadModal(),
            'open-photo': () => openLightboxById(Number(id), action.dataset.scope, Number(action.dataset.activity)),
            'copy-code': copyCode,
            'new-date': () => openDateModal(),
            'edit-date': () => openDateModal(Number(id)),
            'delete-date': () => deleteDate(Number(id)),
            'unlink': unlinkPartner,
            'delete-account': openDeleteAccount,
            'logout': () => logout(true),
            'load-older': loadOlderMessages,
            'delete-message': () => deleteMessage(Number(id)),
            'msg-actions': () => openMessageActions(id),
            'toggle-wish': () => toggleWish(Number(id)),
            'edit-wish': () => editWish(Number(id)),
            'delete-wish': () => deleteWish(Number(id)),
            'shortcuts': () => openModal('shortcutsModal'),
            'create-invite': createInvite,
            'copy-invite': () => copyText($('#inviteUrl').value, 'Lien copié !'),
            'share-invite': shareInvite,
            'accept-request': () => answerRequest(Number(id), true),
            'decline-request': () => answerRequest(Number(id), false),
            'cancel-request': () => answerRequest(Number(id), false),
            'logout-all': logoutAll,
            'restore': () => restoreItem(action.dataset.type, Number(id)),
            'destroy': () => destroyItem(action.dataset.type, Number(id)),
            'empty-trash': emptyTrash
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
    $('#unlinkForm').addEventListener('submit', confirmUnlink);
    $('#deleteAccountForm').addEventListener('submit', confirmDeleteAccount);
    $('#emailCodeForm').addEventListener('submit', confirmEmailCode);
    $('#pfEmail').addEventListener('input', () => {
        $('#pfEmailPwField').classList.toggle('hidden', $('#pfEmail').value.trim().toLowerCase() === (state.user?.email || ''));
    });
    $('#backupNow').addEventListener('click', backupNow);
    $('#albumUndated').addEventListener('click', () => { state.album.undated = !state.album.undated; renderAlbum(); });
    $('#lbQuickDate').addEventListener('submit', quickDatePhoto);
    // On choisit la date (la roue iOS remplit d'abord la date du jour), puis on valide
    ['input', 'change'].forEach(ev => $('#lbDateInput').addEventListener(ev, syncQuickDate));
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
