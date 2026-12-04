/**
 * Films : recherche et affiches via TMDB (The Movie Database, gratuit).
 *  - Clé dans .env : TMDB_API_KEY (clé « API ») ou TMDB_TOKEN (« jeton d'accès en lecture »).
 *  - Sans clé : on ajoute les films par leur titre seulement (tout le reste fonctionne).
 *  - Les affiches sont téléchargées une fois et servies par votre serveur :
 *    les téléphones ne contactent jamais TMDB directement.
 */
const fs = require('fs');
const path = require('path');
const { UPLOAD_DIR } = require('./images');

const API = (process.env.TMDB_API_URL || 'https://api.themoviedb.org/3').replace(/\/$/, '');
const IMAGES = (process.env.TMDB_IMAGE_URL || 'https://image.tmdb.org/t/p').replace(/\/$/, '');
// TMDB fournit deux sortes de clés : la « clé API » (courte) et le « jeton d'accès en lecture »
// (long, commence par eyJ). Les deux sont acceptées, dans l'une ou l'autre variable.
const RAW_KEY = (process.env.TMDB_API_KEY || '').trim();
const RAW_TOKEN = (process.env.TMDB_TOKEN || '').trim();
const isJwt = (v) => /^eyJ/.test(v) && v.length > 80;
const TOKEN = RAW_TOKEN || (isJwt(RAW_KEY) ? RAW_KEY : '');
const KEY = isJwt(RAW_KEY) ? '' : RAW_KEY;
const POSTER_DIR = path.join(UPLOAD_DIR, 'posters');
const enabled = () => !!(KEY || TOKEN);
const FILE_RE = /^\/?[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/;

function get(url, { json = true } = {}) {
    return new Promise((resolve, reject) => {
        const headers = { Accept: json ? 'application/json' : 'image/*', 'User-Agent': 'CosyDiary/1.0' };
        if (TOKEN && json) headers.Authorization = `Bearer ${TOKEN}`;
        const req = require(url.startsWith('http:') ? 'http' : 'https').get(url, { headers, timeout: 10000 }, (res) => {
            const chunks = [];
            res.on('data', (d) => chunks.push(d));
            res.on('end', () => {
                const body = Buffer.concat(chunks);
                if (res.statusCode !== 200) return reject(Object.assign(new Error(`TMDB ${res.statusCode}`), { status: res.statusCode }));
                if (!json) return resolve(body);
                try { resolve(JSON.parse(body.toString('utf8'))); } catch (e) { reject(e); }
            });
        });
        req.on('timeout', () => req.destroy(new Error('TMDB ne répond pas')));
        req.on('error', reject);
    });
}

const withKey = (url) => (KEY ? `${url}${url.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(KEY)}` : url);
const yearOf = (d) => (d && /^\d{4}/.test(d) ? Number(d.slice(0, 4)) : null);

/** Recherche (titres en français) */
async function search(query) {
    if (!enabled()) return [];
    const data = await get(withKey(`${API}/search/movie?language=fr-FR&include_adult=false&query=${encodeURIComponent(query)}`));
    return (data.results || []).slice(0, 8).map(m => ({
        tmdbId: m.id,
        title: m.title || m.original_title,
        originalTitle: m.original_title !== m.title ? m.original_title : null,
        year: yearOf(m.release_date),
        posterPath: m.poster_path && FILE_RE.test(m.poster_path) ? m.poster_path : null,
        overview: m.overview ? m.overview.slice(0, 600) : null
    }));
}

/** Détails d'un film (genres, résumé) */
async function details(tmdbId) {
    const m = await get(withKey(`${API}/movie/${Number(tmdbId)}?language=fr-FR`));
    return {
        tmdbId: m.id,
        title: m.title || m.original_title,
        year: yearOf(m.release_date),
        posterPath: m.poster_path && FILE_RE.test(m.poster_path) ? m.poster_path : null,
        overview: m.overview ? m.overview.slice(0, 2000) : null,
        genres: (m.genres || []).map(g => g.name).slice(0, 4).join(', ') || null
    };
}

/** Fiche complète (durée, réalisation, distribution…), gardée 7 jours en mémoire */
const fullCache = new Map();
async function fullDetails(tmdbId) {
    const id = Number(tmdbId);
    const hit = fullCache.get(id);
    if (hit && Date.now() - hit.at < 7 * 86400000) return hit.data;
    const m = await get(withKey(`${API}/movie/${id}?language=fr-FR&append_to_response=credits`));
    const crew = m.credits?.crew || [];
    const data = {
        originalTitle: m.original_title && m.original_title !== m.title ? m.original_title : null,
        tagline: m.tagline || null,
        runtime: Number(m.runtime) || null,
        releaseDate: m.release_date || null,
        overview: m.overview ? m.overview.slice(0, 2000) : null,
        genres: (m.genres || []).map(g => g.name).slice(0, 4).join(', ') || null,
        directors: crew.filter(c => c.job === 'Director').map(c => c.name).slice(0, 3),
        cast: (m.credits?.cast || []).slice(0, 5).map(c => c.name),
        voteAverage: m.vote_count > 20 ? Math.round(m.vote_average * 10) / 10 : null,
        tmdbUrl: `https://www.themoviedb.org/movie/${id}`
    };
    if (fullCache.size > 500) fullCache.delete(fullCache.keys().next().value);
    fullCache.set(id, { at: Date.now(), data });
    return data;
}

/** Télécharge une affiche (une seule fois) ; renvoie son chemin relatif dans les fichiers */
async function savePoster(posterPath, size = 'w342') {
    if (!posterPath || !FILE_RE.test(posterPath)) return null;
    const file = `${size}-${path.basename(posterPath)}`;
    const dest = path.join(POSTER_DIR, file);
    if (!fs.existsSync(dest)) {
        const buf = await get(`${IMAGES}/${size}/${path.basename(posterPath)}`, { json: false });
        fs.mkdirSync(POSTER_DIR, { recursive: true });
        fs.writeFileSync(`${dest}.part`, buf);
        fs.renameSync(`${dest}.part`, dest);
    }
    return `posters/${file}`;
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Film le plus probable pour un titre tapé à la main (année facultative) :
 * titre identique (avec ou sans accents) d'abord, avec une affiche de préférence.
 */
async function bestMatch(title, year) {
    const results = await search(title);
    if (!results.length) return null;
    const t = norm(title);
    const same = (r) => norm(r.title) === t || norm(r.originalTitle) === t;
    const score = (r) => (same(r) ? 4 : 0) + (year && r.year === year ? 2 : 0) + (r.posterPath ? 1 : 0);
    return [...results].sort((a, b) => score(b) - score(a))[0];
}

module.exports = { enabled, search, details, fullDetails, savePoster, bestMatch, FILE_RE, POSTER_DIR };
