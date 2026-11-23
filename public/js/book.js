/* Cosy Diary — livre souvenir de l'année (à imprimer ou enregistrer en PDF) */
'use strict';

(function () {
    const $ = (s) => document.querySelector(s);
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]));
    const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
    const CAT = { sortie: 'Sortie', restaurant: 'Resto', voyage: 'Voyage', maison: 'Cocooning', culture: 'Culture', sport: 'Sport', nature: 'Nature', fete: 'Fête', autre: 'Autre' };
    const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.2l7.8-7.7 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg>';
    const isVideo = (p) => /\.(mp4|mov|webm)$/i.test(p.filename || '');
    // Vidéos : leur image d'aperçu (le livre est imprimé)
    const img = (p, full) => (isVideo(p) ? (p.thumb ? `/uploads/${p.thumb}` : '/icons/video-poster.svg') : `/uploads/${full ? p.filename : (p.thumb || p.filename)}`);
    const day = (iso) => {
        const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
        return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    };
    const params = new URLSearchParams(location.search);
    const api = async (url) => {
        const r = await fetch(url, { credentials: 'same-origin' });
        if (r.status === 401) { location.replace('/login.html'); throw new Error('Session expirée'); }
        if (!r.ok) throw new Error('Chargement impossible');
        return r.json();
    };

    async function build() {
        const year = Number(params.get('year')) || new Date().getFullYear();
        try {
            const [me, years, stats, activities, photos] = await Promise.all([
                api('/api/auth/me'), api('/api/stats/years'), api(`/api/stats/year/${year}`), api('/api/activities'), api('/api/photos?order=asc')
            ]);
            const user = me.user || me;
            const partner = user.partner?.username || '';
            const list = years.includes(year) ? years : [year, ...years];
            $('#bookYear').innerHTML = list.map(y => `<option value="${y}" ${y === year ? 'selected' : ''}>${y}</option>`).join('');
            $('#bookYear').onchange = (e) => { location.search = `?year=${e.target.value}`; };
            document.title = `Notre année ${year} · Cosy Diary`;

            const acts = activities.filter(a => String(a.date).startsWith(String(year))).sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.id - b.id);
            const yearPhotos = photos.filter(p => String(p.display_date || p.taken_at || p.created_at).startsWith(String(year)));
            const linked = new Set(acts.flatMap(a => (a.photos || []).map(p => p.id)));
            const cover = yearPhotos.find(p => p.is_favorite) || yearPhotos[0];

            let html = `<section class="bk-page bk-cover">
                ${cover ? `<img class="bk-cover-img" src="${img(cover, true)}" alt="">` : `<div class="bk-cover-heart">${HEART}</div>`}
                <div class="bk-cover-text">
                    <p class="bk-kicker">Cosy Diary</p>
                    <h1>Notre année ${year}</h1>
                    <p class="bk-names">${esc(user.username)}${partner ? ` &amp; ${esc(partner)}` : ''}</p>
                    ${stats.daysTogether ? `<p class="bk-days">${stats.daysTogether.toLocaleString('fr-FR')} jours ensemble</p>` : ''}
                </div>
            </section>
            <section class="bk-page bk-summary">
                <h2>L'année en quelques chiffres</h2>
                <div class="bk-stats">
                    ${[[stats.activities, 'souvenirs'], [stats.photos, 'photos'], [stats.placesCount, 'lieux'], [stats.messages, 'messages'], [stats.wishesDone.length, 'envies réalisées'], [stats.questions, 'questions du jour']]
                        .filter(([n]) => n).map(([n, l]) => `<div><strong>${n.toLocaleString('fr-FR')}</strong><span>${l}</span></div>`).join('')}
                </div>
                ${stats.places.length ? `<p class="bk-places"><em>Nos lieux :</em> ${stats.places.map(p => esc(p.name)).join(' · ')}</p>` : ''}
                ${stats.favorite ? `<div class="bk-fav"><p class="bk-kicker">Coup de cœur</p><h3>${esc(stats.favorite.activite)}</h3><p>${day(stats.favorite.date)}${stats.favorite.lieu ? ` · ${esc(stats.favorite.lieu)}` : ''}</p></div>` : ''}
            </section>`;

            for (let m = 0; m < 12; m++) {
                const mm = String(m + 1).padStart(2, '0');
                const monthActs = acts.filter(a => String(a.date).slice(5, 7) === mm);
                const monthPhotos = yearPhotos.filter(p => String(p.display_date || p.taken_at || p.created_at).slice(5, 7) === mm && !linked.has(p.id));
                if (!monthActs.length && !monthPhotos.length) continue;
                html += `<section class="bk-page bk-month"><h2 class="bk-month-title">${MONTHS[m]} <span>${year}</span></h2>`;
                for (const a of monthActs) {
                    const ph = (a.photos || []).slice(0, 4);
                    html += `<article class="bk-entry">
                        <p class="bk-date">${day(a.date)}${a.heure ? ` · ${String(a.heure).slice(0, 5).replace(':', ' h ')}` : ''}</p>
                        <h3>${esc(a.activite)}</h3>
                        <p class="bk-meta">${[a.lieu && esc(a.lieu), a.category && CAT[a.category], a.author_name && `par ${esc(a.author_name)}`].filter(Boolean).join(' · ')}
                            ${a.mood ? `<span class="bk-mood" aria-label="Coup de cœur ${a.mood} sur 5">${HEART.repeat(a.mood)}</span>` : ''}</p>
                        ${a.ressenti ? `<p class="bk-text">${esc(a.ressenti)}</p>` : ''}
                        ${ph.length ? `<div class="bk-photos n${ph.length}">${ph.map(p => `<figure><img src="${img(p, ph.length === 1)}" alt="">${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ''}</figure>`).join('')}</div>` : ''}
                    </article>`;
                }
                if (monthPhotos.length) {
                    html += `<div class="bk-gallery">${monthPhotos.slice(0, 12).map(p => `<figure><img src="${img(p)}" alt="">${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ''}</figure>`).join('')}</div>`;
                }
                html += '</section>';
            }
            if (!acts.length && !yearPhotos.length) {
                html += `<section class="bk-page bk-empty"><p>Aucun souvenir ni photo en ${year} pour l'instant.</p></section>`;
            }
            html += `<section class="bk-page bk-end"><div class="bk-cover-heart">${HEART}</div><h2>À suivre…</h2><p>Les plus belles pages restent à écrire.</p></section>`;
            $('#book').innerHTML = html;

            // Attendre les images avant de proposer l'impression
            const imgs = [...document.querySelectorAll('#book img')];
            await Promise.all(imgs.map(i => (i.complete ? null : new Promise(r => { i.onload = i.onerror = r; }))));
            $('#bookPrint').disabled = false;
            $('#bookHint').textContent = 'Pour un PDF, choisissez « Enregistrer en PDF » comme imprimante.';
        } catch (e) {
            $('#bookHint').textContent = e.message;
        }
    }

    $('#bookPrint').addEventListener('click', () => window.print());
    build();
})();
