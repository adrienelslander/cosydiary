/**
 * Miniatures des photos.
 * `sharp` est une dépendance OPTIONNELLE : s'il n'est pas disponible sur le serveur,
 * l'application fonctionne normalement et affiche simplement les photos originales.
 */
const path = require('path');
const fs = require('fs');
const { promisePool } = require('../config/db');

// Dossier des photos : configurable (UPLOAD_DIR dans .env), par défaut public/uploads
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, '..', 'public', 'uploads'));
const THUMB_DIR = path.join(UPLOAD_DIR, 'thumbs');
const THUMB_SIZE = 640;

let sharp = null;
try {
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

/**
 * Supprime du disque le fichier d'une photo (et sa miniature) UNIQUEMENT si plus aucune
 * ligne ne le référence (les copies de souvenirs partagent les mêmes fichiers).
 */
async function removePhotoFiles(filename, thumbFilename) {
    const [[{ n }]] = await promisePool.query('SELECT COUNT(*) AS n FROM photos WHERE filename = ?', [filename]);
    if (Number(n) > 0) return false;
    fs.unlink(path.join(UPLOAD_DIR, path.basename(filename)), () => {});
    if (thumbFilename) fs.unlink(path.join(UPLOAD_DIR, 'thumbs', path.basename(thumbFilename)), () => {});
    return true;
}

/** Retire la localisation GPS des photos déjà présentes (une seule fois, sans perte de qualité) */
async function stripExistingLocations() {
    const { stripFileLocation } = require('./privacy');
    const [done] = await promisePool.query("SELECT value FROM app_settings WHERE name = 'gps_stripped_v1'");
    if (done.length) return;
    const [rows] = await promisePool.query('SELECT DISTINCT filename FROM photos');
    let n = 0;
    for (const r of rows) {
        try {
            const file = path.join(UPLOAD_DIR, path.basename(r.filename));
            if (fs.existsSync(file) && stripFileLocation(file)) n++;
        } catch (e) { /* fichier illisible : ignoré */ }
        await new Promise(res => setTimeout(res, 5));
    }
    const avatarDir = path.join(UPLOAD_DIR, 'avatars');
    if (fs.existsSync(avatarDir)) {
        for (const f of fs.readdirSync(avatarDir)) {
            try { if (stripFileLocation(path.join(avatarDir, f))) n++; } catch (e) { /* ignoré */ }
        }
    }
    await promisePool.query("INSERT INTO app_settings (name, value) VALUES ('gps_stripped_v1', ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [new Date().toISOString()]);
    if (n) console.log(`📍 Localisation GPS retirée de ${n} photo(s) existante(s)`);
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

module.exports = { available, makeThumb, removePhotoFiles, backfillThumbs, stripExistingLocations, UPLOAD_DIR };
