/**
 * Coordonnées des lieux des souvenirs (pour la carte), via OpenStreetMap Nominatim.
 *  - Seul le nom du lieu est envoyé (ex. « Annecy »), jamais le souvenir.
 *  - Résultats gardés en base (table places) : chaque lieu n'est cherché qu'une fois.
 *  - Une requête par seconde au plus (règle d'usage de Nominatim).
 *  - GEOCODING=false dans .env pour désactiver complètement.
 */
const { promisePool } = require('../config/db');

const ENABLED = process.env.GEOCODING !== 'false';
const ENDPOINT = process.env.GEOCODING_URL || 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = `CosyDiary/1.0 (${(process.env.PUBLIC_URL || 'self-hosted').replace(/^https?:\/\//, '')})`;

const keyOf = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 191);
const queue = new Set();
let running = false;

function getJson(url) {
    return new Promise((resolve, reject) => {
        const req = require(url.startsWith('http:') ? 'http' : 'https').get(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, timeout: 10000 }, (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (d) => { body += d; });
            res.on('end', () => {
                if (res.statusCode === 429) return reject(Object.assign(new Error('Trop de requêtes'), { retry: true }));
                if (res.statusCode !== 200) return reject(new Error(`Nominatim ${res.statusCode}`));
                try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
            });
        });
        req.on('timeout', () => req.destroy(new Error('délai dépassé')));
        req.on('error', reject);
    });
}

async function lookup(name) {
    const [hit] = await getJson(`${ENDPOINT}?format=jsonv2&limit=1&accept-language=fr&q=${encodeURIComponent(name)}`);
    return hit ? { lat: Number(hit.lat), lng: Number(hit.lon), label: String(hit.display_name || '').slice(0, 255) } : null;
}

async function work() {
    if (running) return;
    running = true;
    try {
        while (queue.size) {
            const name = queue.values().next().value;
            queue.delete(name);
            const key = keyOf(name);
            const [[known]] = await promisePool.query('SELECT name_key FROM places WHERE name_key = ?', [key]);
            if (known) continue;
            try {
                const hit = await lookup(name);
                await promisePool.query(
                    `INSERT INTO places (name_key, name, lat, lng, label, found) VALUES (?, ?, ?, ?, ?, ?)
                     ON DUPLICATE KEY UPDATE lat = VALUES(lat), lng = VALUES(lng), label = VALUES(label), found = VALUES(found)`,
                    [key, String(name).trim().slice(0, 255), hit?.lat ?? null, hit?.lng ?? null, hit?.label ?? null, hit ? 1 : 0]
                );
            } catch (e) {
                if (e.retry) { queue.add(name); await new Promise(r => setTimeout(r, 30000)); }
                else console.warn(`Carte : lieu « ${name} » introuvable pour l'instant (${e.message})`);
            }
            await new Promise(r => setTimeout(r, 1100));
        }
    } finally {
        running = false;
    }
}

/** Demande les coordonnées de lieux (en arrière-plan) */
function enqueue(names) {
    if (!ENABLED) return;
    for (const n of [].concat(names)) if (keyOf(n)) queue.add(String(n).trim());
    work().catch(e => console.warn('Carte :', e.message));
}

/** Coordonnées connues pour une liste de noms : Map(clé → {lat, lng}) ; les inconnus sont mis en file */
async function resolve(names) {
    const keys = [...new Set(names.map(keyOf).filter(Boolean))];
    if (!keys.length) return { coords: new Map(), pending: 0 };
    const [rows] = await promisePool.query('SELECT name_key, lat, lng, found FROM places WHERE name_key IN (?)', [keys]);
    const coords = new Map(rows.filter(r => r.found).map(r => [r.name_key, { lat: Number(r.lat), lng: Number(r.lng) }]));
    const known = new Set(rows.map(r => r.name_key));
    const missing = names.filter(n => keyOf(n) && !known.has(keyOf(n)));
    if (missing.length) enqueue(missing);
    return { coords, pending: ENABLED ? new Set(missing.map(keyOf)).size : 0 };
}

module.exports = { enqueue, resolve, keyOf, enabled: () => ENABLED };
