/**
 * Miniatures des photos.
 * `sharp` est une dépendance OPTIONNELLE : s'il n'est pas disponible sur le serveur,
 * l'application fonctionne normalement et affiche simplement les photos originales.
 */
const path = require('path');
const fs = require('fs');
const { promisePool } = require('../config/db');

const UPLOAD_DIR = path.join(__dirname, '..', 'public', 'uploads');
const THUMB_DIR = path.join(UPLOAD_DIR, 'thumbs');
const THUMB_SIZE = 640;

let sharp = null;
try {
    // eslint-disable-next-line global-require
    sharp = require('sharp');
    sharp.cache(false);
    sharp.concurrency(1);
} catch (e) {
    sharp = null;
}

const available = () => !!sharp;

/** Crée la miniature (WebP) d'une photo. Renvoie { thumb, width, height } ou null. */
async function makeThumb(filename) {
    if (!sharp) return null;
    const src = path.join(UPLOAD_DIR, path.basename(filename));
    if (!fs.existsSync(src)) return null;
    fs.mkdirSync(THUMB_DIR, { recursive: true });

    const thumb = `${path.basename(filename, path.extname(filename))}.webp`;
    const image = sharp(src, { failOn: 'none', animated: false }).rotate();
    const meta = await image.metadata();
    await image
        .resize(THUMB_SIZE, THUMB_SIZE, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 78 })
        .toFile(path.join(THUMB_DIR, thumb));

    // Dimensions après correction de l'orientation EXIF
    const rotated = meta.orientation && meta.orientation >= 5;
    return {
        thumb: `thumbs/${thumb}`,
        width: rotated ? meta.height : meta.width,
        height: rotated ? meta.width : meta.height
    };
}

function removeThumb(thumbFilename) {
    if (!thumbFilename) return;
    fs.unlink(path.join(UPLOAD_DIR, 'thumbs', path.basename(thumbFilename)), () => {});
}

/** Génère en arrière-plan les miniatures des photos existantes (une à la fois). */
async function backfillThumbs() {
    if (!sharp) {
        console.log('ℹ️  sharp indisponible : pas de miniatures (les photos originales sont utilisées).');
        return;
    }
    const [rows] = await promisePool.query(
        "SELECT id, filename FROM photos WHERE thumb_filename IS NULL AND mime_type <> 'image/gif' ORDER BY id DESC"
    );
    if (!rows.length) return;
    console.log(`🖼  Génération de ${rows.length} miniature(s) en arrière-plan…`);
    let done = 0;
    for (const row of rows) {
        try {
            const t = await makeThumb(row.filename);
            await promisePool.query(
                'UPDATE photos SET thumb_filename = ?, width = ?, height = ? WHERE id = ?',
                [t ? t.thumb : '', t?.width || null, t?.height || null, row.id]
            );
            done++;
        } catch (e) {
            // Fichier illisible : on marque pour ne pas réessayer en boucle
            await promisePool.query("UPDATE photos SET thumb_filename = '' WHERE id = ?", [row.id]).catch(() => {});
        }
        await new Promise(r => setTimeout(r, 30)); // ne pas monopoliser le serveur
    }
    console.log(`✅ ${done} miniature(s) générée(s)`);
}

module.exports = { available, makeThumb, removeThumb, backfillThumbs, UPLOAD_DIR };
