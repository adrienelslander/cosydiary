/**
 * Fonds de carte servis par le serveur lui-même, avec un cache sur disque.
 *
 *  - les navigateurs ne contactent plus le fournisseur de cartes (il ne voit pas l'adresse IP
 *    des utilisateurs) et la clé éventuelle reste sur le serveur ;
 *  - chaque morceau de carte n'est demandé qu'une fois (30 jours), comme le demande OpenStreetMap ;
 *  - réservé aux personnes connectées (la carte est dans l'application).
 *
 * MAP_TILES_URL : modèle d'adresse, {z}/{x}/{y} (défaut : OpenStreetMap, pour un usage modéré).
 *   Pour un site public, un fournisseur avec quota, par exemple MapTiler :
 *   MAP_TILES_URL=https://api.maptiler.com/maps/streets-v2/256/{z}/{x}/{y}.png?key=VOTRE_CLE
 *   MAP_TILES_ATTRIBUTION=© MapTiler © les contributeurs d'OpenStreetMap
 * TILE_CACHE_DIR : dossier du cache (défaut : à côté du dossier des photos).
 */
const fs = require('fs');
const path = require('path');
const { UPLOAD_DIR } = require('./images');

const TEMPLATE = process.env.MAP_TILES_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = process.env.MAP_TILES_ATTRIBUTION || '© les contributeurs d\'OpenStreetMap';
const CACHE_DIR = path.resolve(process.env.TILE_CACHE_DIR || path.join(path.dirname(UPLOAD_DIR), 'tile-cache'));
const MAX_AGE = 30 * 86400 * 1000;
const MAX_ZOOM = 19;
const USER_AGENT = `CosyDiary/${require('../package.json').version} (${process.env.PUBLIC_URL || 'site personnel'})`;
const inflight = new Map();

/** Coordonnées valides, ou null */
function parse(z, x, y) {
    const [Z, X, Y] = [z, x, y].map(v => (/^\d{1,7}$/.test(String(v)) ? Number(v) : NaN));
    if (!(Z >= 0 && Z <= MAX_ZOOM)) return null;
    const n = 2 ** Z;
    if (!(X >= 0 && X < n && Y >= 0 && Y < n)) return null;
    return { z: Z, x: X, y: Y };
}

function typeOf(buf) {
    if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
    if (buf[0] === 0xFF && buf[1] === 0xD8) return 'image/jpeg';
    if (buf.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
    return null;
}

async function download(t, file) {
    const url = TEMPLATE.replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y);
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`fournisseur de cartes : ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!typeOf(buf) || buf.length > 2 * 1024 * 1024) throw new Error('réponse inattendue du fournisseur de cartes');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, file);
    return buf;
}

/** Morceau de carte (depuis le cache, sinon téléchargé une fois) */
async function getTile(t) {
    const file = path.join(CACHE_DIR, String(t.z), String(t.x), `${t.y}.tile`);
    try {
        const st = fs.statSync(file);
        if (Date.now() - st.mtimeMs < MAX_AGE) return fs.readFileSync(file);
    } catch (e) { /* pas encore en cache */ }
    if (!inflight.has(file)) {
        inflight.set(file, download(t, file).finally(() => inflight.delete(file)));
    }
    try {
        return await inflight.get(file);
    } catch (e) {
        // Fournisseur injoignable : une version plus ancienne vaut mieux que rien
        if (fs.existsSync(file)) return fs.readFileSync(file);
        throw e;
    }
}

module.exports = { parse, getTile, typeOf, ATTRIBUTION, CACHE_DIR };
