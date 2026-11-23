/* ============================================================
   Carte des souvenirs (Journal → Carte)
   Leaflet est servi par le site lui-même (/vendor/leaflet) et
   chargé seulement à la première ouverture de la carte.
   ============================================================ */

const journalMap = { map: null, layer: null, loading: null, retries: 0 };

function loadLeaflet() {
    if (window.L) return Promise.resolve();
    if (journalMap.loading) return journalMap.loading;
    journalMap.loading = new Promise((resolve, reject) => {
        const css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = '/vendor/leaflet/leaflet.css';
        document.head.appendChild(css);
        const js = document.createElement('script');
        js.src = '/vendor/leaflet/leaflet.js';
        js.onload = resolve;
        js.onerror = () => { journalMap.loading = null; reject(new Error('Carte indisponible (hors ligne ?)')); };
        document.head.appendChild(js);
    });
    return journalMap.loading;
}

function setJournalView(view) {
    state.journalView = view;
    const map = view === 'map';
    $$('[data-journal-view]').forEach(b => {
        b.classList.toggle('active', b.dataset.journalView === view);
        b.setAttribute('aria-pressed', b.dataset.journalView === view ? 'true' : 'false');
    });
    $('#page-journal').classList.toggle('is-map', map);
    $('#journalMapWrap').classList.toggle('hidden', !map);
    if (map) showJournalMap();
}

async function showJournalMap() {
    const info = $('#journalMapInfo');
    info.textContent = 'Chargement de la carte…';
    try {
        await loadLeaflet();
        if (!journalMap.map) {
            // Écran tactile : on zoome avec deux doigts (les boutons +/− gêneraient les bulles)
            journalMap.map = L.map('journalMap', { zoomControl: !window.matchMedia('(pointer: coarse)').matches, attributionControl: true, scrollWheelZoom: true });
            L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
                maxZoom: 18,
                // OpenStreetMap demande l'origine du site (le reste de l'app n'envoie aucun « referer »)
                referrerPolicy: 'strict-origin-when-cross-origin',
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'
            }).addTo(journalMap.map);
            journalMap.layer = L.layerGroup().addTo(journalMap.map);
            journalMap.map.setView([46.6, 2.4], 5);
        }
        requestAnimationFrame(() => journalMap.map.invalidateSize());
        await refreshJournalMap(true);
    } catch (e) {
        info.textContent = e.message;
    }
}

async function refreshJournalMap(fit) {
    const data = await api('/api/activities/map');
    const info = $('#journalMapInfo');
    if (!data.enabled) { info.textContent = 'La carte est désactivée sur ce serveur (GEOCODING=false).'; return; }

    // Un repère par lieu, avec tous les souvenirs qui s'y sont passés
    const groups = new Map();
    for (const p of data.points) {
        const k = `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
        if (!groups.has(k)) groups.set(k, { lat: p.lat, lng: p.lng, lieu: p.lieu, items: [] });
        groups.get(k).items.push(p);
    }
    journalMap.layer.clearLayers();
    const bounds = [];
    for (const g of groups.values()) {
        const n = g.items.length;
        const marker = L.marker([g.lat, g.lng], {
            icon: L.divIcon({ className: 'map-pin-wrap', html: `<span class="map-pin">${n > 1 ? `<b>${n}</b>` : icon('heart-fill')}</span>`, iconSize: [36, 44], iconAnchor: [18, 42], popupAnchor: [0, -38] }),
            title: g.lieu,
            alt: `${g.lieu} : ${n} souvenir${n > 1 ? 's' : ''}`,
            keyboard: true
        });
        marker.bindPopup(`<div class="map-pop"><strong>${esc(g.lieu)}</strong><ul>${g.items.slice(0, 8).map(a => `
            <li><button type="button" data-action="open-activity" data-id="${a.id}"><span>${esc(a.activite)}</span><time>${fmtDate(parseDate(String(a.date).slice(0, 10)), { day: 'numeric', month: 'short', year: 'numeric' })}</time></button></li>`).join('')}
            </ul>${n > 8 ? `<p>et ${n - 8} autre${n - 8 > 1 ? 's' : ''}</p>` : ''}</div>`, { maxWidth: 280 });
        marker.addTo(journalMap.layer);
        bounds.push([g.lat, g.lng]);
    }
    if (fit && bounds.length) journalMap.map.fitBounds(bounds, { padding: [40, 40], maxZoom: 12 });

    const places = groups.size;
    info.textContent = !data.withPlace
        ? 'Ajoutez un lieu à vos souvenirs pour les voir apparaître sur la carte.'
        : `${data.points.length} souvenir${data.points.length > 1 ? 's' : ''} dans ${places} lieu${places > 1 ? 'x' : ''}`
            + (data.pending ? ` · localisation de ${data.pending} lieu${data.pending > 1 ? 'x' : ''} en cours…` : '');
    // Lieux en cours de localisation : on revient voir quelques secondes plus tard
    clearTimeout(journalMap.retryTimer);
    if (data.pending && journalMap.retries < 8 && state.journalView === 'map') {
        journalMap.retries++;
        journalMap.retryTimer = setTimeout(() => refreshJournalMap(!bounds.length), 4000);
    } else journalMap.retries = 0;
}

document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-journal-view]');
    if (b) setJournalView(b.dataset.journalView);
});
