const express = require('express');
const router = express.Router();
const { attachReactions } = require('../lib/reactions');
const multer = require('multer');
const fs = require('fs');
const crypto = require('crypto');
const { promisePool, localDate } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const images = require('../lib/images');
const realtime = require('../lib/realtime');
const { stripFileLocation } = require('../lib/privacy');
const { rateLimit } = require('../lib/ratelimit');
const quota = require('../lib/quota');
const { hasVideoSignature, stripVideoLocation } = require('../lib/video');
const path = require('path');

const { UPLOAD_DIR } = images;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_FILES = 30;

// L'extension est déduite du type réel (et non du nom d'origine) :
// impossible de déposer un .html ou .svg déguisé.
const EXTENSIONS = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'image/webp': '.webp',
    // Vidéos (iPhone : .mov / .mp4)
    'video/mp4': '.mp4',
    'video/quicktime': '.mov',
    'video/webm': '.webm'
};
const isVideo = (mime) => /^video\//.test(mime);
const MAX_IMAGE = 15 * 1024 * 1024;
const MAX_VIDEO = Number(process.env.MAX_VIDEO_MB || 300) * 1024 * 1024;

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        fs.mkdirSync(UPLOAD_DIR, { recursive: true });
        cb(null, UPLOAD_DIR);
    },
    // Nom de fichier imprévisible (128 bits aléatoires)
    filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(16).toString('hex')}${EXTENSIONS[file.mimetype]}`)
});

const upload = multer({
    storage,
    fileFilter: (req, file, cb) => {
        if (EXTENSIONS[file.mimetype] && (file.fieldname !== 'poster' || !isVideo(file.mimetype))) return cb(null, true);
        const err = new Error('Type de fichier non autorisé : photos JPG, PNG, GIF, WebP ou vidéos MP4, MOV, WebM.');
        err.status = 400;
        cb(err, false);
    },
    limits: { fileSize: MAX_VIDEO, files: MAX_FILES + 1 }
});

const uploadLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 300, message: 'Beaucoup de photos envoyées en peu de temps : réessayez un peu plus tard.' });

function cleanDate(value) {
    if (!value) return null;
    const v = String(value).trim();
    if (!DATE_RE.test(v)) return null;
    const d = new Date(`${v}T12:00:00Z`);
    if (isNaN(d.getTime()) || d.getUTCFullYear() < 1900 || d.getUTCFullYear() > 2100) return null;
    return v;
}

function cleanCaption(value) {
    if (!value) return null;
    const v = String(value).trim().substring(0, 1000);
    return v || null;
}

// Vérifie la signature binaire réelle du fichier (le type MIME envoyé peut être falsifié)
function hasImageSignature(filePath) {
    try {
        const fd = fs.openSync(filePath, 'r');
        const b = Buffer.alloc(12);
        fs.readSync(fd, b, 0, 12, 0);
        fs.closeSync(fd);
        if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return true;
        if (b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return true;
        if (b.slice(0, 4).toString('ascii') === 'GIF8') return true;
        if (b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP') return true;
        return false;
    } catch (e) {
        return false;
    }
}

function removeUploaded(files) {
    for (const f of files || []) if (f) fs.unlink(f.path, () => {});
}

/** Miniature d'une vidéo, à partir de l'image d'aperçu envoyée par le navigateur */
async function videoThumb(poster) {
    if (!poster || !hasImageSignature(poster.path)) return null;
    const t = await images.makeThumb(poster.filename).catch(() => null);
    if (t) return t;
    // Sans « sharp » : l'aperçu lui-même sert de miniature
    const name = `thumbs/${poster.filename}`;
    fs.mkdirSync(path.join(UPLOAD_DIR, 'thumbs'), { recursive: true });
    fs.copyFileSync(poster.path, path.join(UPLOAD_DIR, name));
    return { thumb: name, width: null, height: null };
}

/** Date d'affichage / de classement : la date choisie, sinon le jour d'ajout (fuseau de l'application) */
function withDisplayDate(p) {
    return { ...p, display_date: p.taken_at || localDate(p.created_at) };
}

router.use(authenticateToken);

// Toutes les photos du couple, dans l'ordre chronologique
router.get('/', async (req, res) => {
    try {
        if (!req.user.coupleId) return res.json([]);
        const asc = req.query.order === 'asc';
        const [rows] = await promisePool.query(
            `SELECT p.id, p.user_id, p.couple_id, p.filename, p.original_name, p.mime_type, p.size,
                    p.caption, p.taken_at, p.created_at, u.username AS author_name,
                    NULLIF(p.thumb_filename, '') AS thumb, p.width, p.height, p.is_favorite, p.activity_id
             FROM photos p
             LEFT JOIN users u ON u.id = p.user_id
             WHERE p.couple_id = ? AND p.deleted_at IS NULL`,
            [req.user.coupleId]
        );
        const photos = rows.map(withDisplayDate).sort((a, b) => {
            const d = a.display_date < b.display_date ? -1 : a.display_date > b.display_date ? 1 : 0;
            const tie = d || (new Date(a.created_at) - new Date(b.created_at)) || (a.id - b.id);
            return asc ? tie : -tie;
        });
        res.json(await attachReactions('photo', photos));
    } catch (error) {
        console.error('Erreur lors de la récupération des photos:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Envoi d'une ou plusieurs photos ("photo" ou "photos" ; métadonnées "meta" = [{caption, takenAt, activityId}])
router.post('/', uploadLimiter, (req, res, next) => {
    upload.fields([{ name: 'photo', maxCount: 1 }, { name: 'photos', maxCount: MAX_FILES }, { name: 'poster', maxCount: 1 }])(req, res, (err) => {
        if (err) {
            removeUploaded([...(req.files?.photo || []), ...(req.files?.photos || []), ...(req.files?.poster || [])]);
            if (err instanceof multer.MulterError) {
                const messages = {
                    LIMIT_FILE_SIZE: `Fichier trop lourd (vidéos : ${Math.round(MAX_VIDEO / 1048576)} Mo maximum).`,
                    LIMIT_FILE_COUNT: `${MAX_FILES} photos maximum à la fois.`,
                    LIMIT_UNEXPECTED_FILE: `${MAX_FILES} photos maximum à la fois.`
                };
                return res.status(400).json({ error: messages[err.code] || 'Envoi invalide.' });
            }
            return res.status(err.status || 500).json({ error: err.message || 'Erreur lors de l\'envoi.' });
        }
        next();
    });
}, async (req, res) => {
    const files = [...(req.files?.photo || []), ...(req.files?.photos || [])];
    // Image d'aperçu d'une vidéo, extraite par le navigateur (une vidéo par envoi)
    const poster = req.files?.poster?.[0] || null;
    try {
        if (!files.length) return res.status(400).json({ error: 'Aucune photo fournie.' });
        if (!req.user.coupleId) {
            removeUploaded(files);
            return res.status(400).json({ error: 'Votre compte n\'est rattaché à aucun couple.' });
        }
        const invalid = files.filter(f => !(isVideo(f.mimetype) ? hasVideoSignature(f.path) : hasImageSignature(f.path)));
        if (invalid.length) {
            removeUploaded([...files, poster]);
            return res.status(400).json({ error: `Fichier non reconnu : ${invalid[0].originalname}` });
        }
        const heavy = files.find(f => !isVideo(f.mimetype) && f.size > MAX_IMAGE);
        if (heavy) {
            removeUploaded([...files, poster]);
            return res.status(400).json({ error: `Photo trop lourde (15 Mo maximum) : ${heavy.originalname}` });
        }
        if (poster && !hasImageSignature(poster.path)) { removeUploaded([poster]); }
        const room = await quota.check(req.user.coupleId, files.reduce((n, f) => n + f.size, 0));
        if (!room.ok) {
            removeUploaded([...files, poster]);
            return res.status(413).json({ error: quota.fullMessage(room), quota: true });
        }

        let meta = [];
        try {
            meta = req.body.meta ? JSON.parse(req.body.meta) : [];
            if (!Array.isArray(meta)) meta = [];
        } catch (e) {
            meta = [];
        }

        const [ownActs] = await promisePool.query('SELECT id FROM activities WHERE couple_id = ? AND deleted_at IS NULL', [req.user.coupleId]);
        const actIds = new Set(ownActs.map(a => a.id));
        const cleanActivity = (v) => (actIds.has(Number(v)) ? Number(v) : null);
        const commonActivity = cleanActivity(req.body.activityId);
        const commonCaption = cleanCaption(req.body.caption);
        const commonDate = cleanDate(req.body.takenAt || req.body.taken_at);

        const created = [];
        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            const m = meta[i] || {};
            const caption = m.caption !== undefined ? cleanCaption(m.caption) : commonCaption;
            const takenAt = m.takenAt !== undefined ? cleanDate(m.takenAt) : commonDate;
            const activityId = m.activityId !== undefined ? cleanActivity(m.activityId) : commonActivity;

            // Vie privée : la position GPS est retirée du fichier (sans perte de qualité)
            const video = isVideo(file.mimetype);
            try { if (video) stripVideoLocation(file.path); else stripFileLocation(file.path); } catch (e) { /* fichier laissé tel quel */ }
            const size = fs.statSync(file.path).size;

            let thumb = null;
            if (video) thumb = await videoThumb(i === 0 && poster && fs.existsSync(poster.path) ? poster : null);
            else if (file.mimetype !== 'image/gif') thumb = await images.makeThumb(file.filename).catch(() => null);

            const [result] = await promisePool.query(
                `INSERT INTO photos (user_id, couple_id, filename, original_name, mime_type, size, caption, taken_at,
                                     thumb_filename, width, height, activity_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [req.user.id, req.user.coupleId, file.filename, String(file.originalname).substring(0, 255),
                    file.mimetype, size, caption, takenAt,
                    thumb ? thumb.thumb : (images.available() || video ? '' : null), thumb?.width || null, thumb?.height || null, activityId]
            );
            created.push({ id: result.insertId, filename: file.filename, thumb: thumb?.thumb || null, mime_type: file.mimetype, caption, taken_at: takenAt, activity_id: activityId, url: `/uploads/${file.filename}` });
        }

        realtime.changed(req.user, 'photos', {
            pushPayload: {
                title: req.user.username,
                body: created.length > 1 ? `a ajouté ${created.length} photos à l'album` : 'a ajouté une photo à l\'album',
                url: '/app#album',
                tag: 'photos'
            }
        });
        removeUploaded([poster]);
        res.status(201).json({ ...created[0], photos: created, count: created.length });
    } catch (error) {
        console.error('❌ Erreur lors de l\'upload de la photo:', error);
        removeUploaded([...files, poster]);
        res.status(500).json({ error: 'Erreur serveur lors de l\'enregistrement.' });
    }
});

async function findOwned(req, res) {
    const [rows] = await promisePool.query('SELECT * FROM photos WHERE id = ? AND deleted_at IS NULL', [req.params.id]);
    if (!rows.length) {
        res.status(404).json({ error: 'Photo non trouvée.' });
        return null;
    }
    if (!req.user.coupleId || rows[0].couple_id !== req.user.coupleId) {
        res.status(403).json({ error: 'Non autorisé.' });
        return null;
    }
    return rows[0];
}

// Modifier la légende, la date, le favori, le souvenir associé
router.put('/:id', async (req, res) => {
    try {
        const photo = await findOwned(req, res);
        if (!photo) return;

        const caption = req.body.caption !== undefined ? cleanCaption(req.body.caption) : photo.caption;
        const takenAt = req.body.takenAt !== undefined ? cleanDate(req.body.takenAt) : photo.taken_at;
        const isFavorite = req.body.isFavorite !== undefined ? Boolean(req.body.isFavorite) : Boolean(photo.is_favorite);

        let activityId = photo.activity_id;
        if (req.body.activityId !== undefined) {
            activityId = null;
            if (req.body.activityId) {
                const [a] = await promisePool.query('SELECT id FROM activities WHERE id = ? AND couple_id = ? AND deleted_at IS NULL', [req.body.activityId, req.user.coupleId]);
                activityId = a.length ? a[0].id : null;
            }
        }

        await promisePool.query(
            'UPDATE photos SET caption = ?, taken_at = ?, is_favorite = ?, activity_id = ? WHERE id = ?',
            [caption, takenAt, isFavorite, activityId, photo.id]
        );
        realtime.changed(req.user, 'photos');
        res.json({ id: photo.id, caption, taken_at: takenAt, is_favorite: isFavorite ? 1 : 0, activity_id: activityId, display_date: takenAt || localDate(photo.created_at) });
    } catch (error) {
        console.error('Erreur lors de la modification de la photo:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Supprimer = mettre à la corbeille (restaurable pendant 30 jours)
router.delete('/:id', async (req, res) => {
    try {
        const photo = await findOwned(req, res);
        if (!photo) return;
        await promisePool.query('UPDATE photos SET deleted_at = NOW(), deleted_by = ? WHERE id = ?', [req.user.id, photo.id]);
        realtime.changed(req.user, 'photos');
        res.json({ message: 'Photo placée dans la corbeille.', trashed: true });
    } catch (error) {
        console.error('Erreur lors de la suppression de la photo:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;
module.exports.withDisplayDate = withDisplayDate;
