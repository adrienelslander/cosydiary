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
const KEY = process.env.TMDB_API_KEY || '';
const TOKEN = process.env.TMDB_TOKEN || '';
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

module.exports = { enabled, search, details, savePoster, FILE_RE, POSTER_DIR };
