const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { promisePool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const images = require('../lib/images');
const realtime = require('../lib/realtime');

const UPLOAD_DIR = path.join(__dirname, '..', 'public', 'uploads');
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_FILES = 30;

// L'extension est déduite du type réel (et non du nom d'origine) :
// impossible de déposer un .html ou .svg déguisé.
const EXTENSIONS = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'image/webp': '.webp'
};

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        fs.mkdirSync(UPLOAD_DIR, { recursive: true });
        cb(null, UPLOAD_DIR);
    },
    filename: (req, file, cb) => {
        const unique = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
        cb(null, unique + EXTENSIONS[file.mimetype]);
    }
});

const upload = multer({
    storage,
    fileFilter: (req, file, cb) => {
        if (EXTENSIONS[file.mimetype]) return cb(null, true);
        const err = new Error('Type de fichier non autorisé. Utilisez JPG, PNG, GIF ou WebP.');
        err.status = 400;
        cb(err, false);
    },
    limits: { fileSize: 15 * 1024 * 1024, files: MAX_FILES }
});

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
        if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return true;                 // JPEG
        if (b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return true; // PNG
        if (b.slice(0, 4).toString('ascii') === 'GIF8') return true;                       // GIF
        if (b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP') return true; // WebP
        return false;
    } catch (e) {
        return false;
    }
}

function removeFiles(files) {
    for (const f of files || []) {
        fs.unlink(f.path, () => {});
    }
}

router.use(authenticateToken);

// Date utilisée pour le classement chronologique :
// la date choisie par l'utilisateur, sinon la date d'ajout.
const SORT_DATE = 'COALESCE(p.taken_at, DATE(p.created_at))';

// Toutes les photos du couple, dans l'ordre chronologique (plus récentes en premier)
router.get('/', async (req, res) => {
    try {
        if (!req.user.coupleId) return res.json([]);

        const order = req.query.order === 'asc' ? 'ASC' : 'DESC';
        const [photos] = await promisePool.query(
            `SELECT p.id, p.user_id, p.couple_id, p.filename, p.original_name, p.mime_type, p.size,
                    p.caption, p.taken_at, p.created_at, u.username AS author_name,
                    NULLIF(p.thumb_filename, '') AS thumb, p.width, p.height, p.is_favorite, p.activity_id,
                    DATE_FORMAT(${SORT_DATE}, '%Y-%m-%d') AS display_date
             FROM photos p
             LEFT JOIN users u ON u.id = p.user_id
             WHERE p.couple_id = ?
             ORDER BY ${SORT_DATE} ${order}, p.created_at ${order}, p.id ${order}`,
            [req.user.coupleId]
        );
        res.json(photos);
    } catch (error) {
        console.error('Erreur lors de la récupération des photos:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Upload d'une ou plusieurs photos.
// Champs acceptés : "photo" (ancien formulaire) ou "photos" (multiple).
// Métadonnées : "caption" / "takenAt" (communes) ou "meta" = JSON [{caption, takenAt}, ...] par photo.
router.post('/', (req, res, next) => {
    upload.fields([{ name: 'photo', maxCount: 1 }, { name: 'photos', maxCount: MAX_FILES }])(req, res, (err) => {
        if (err) {
            removeFiles([...(req.files?.photo || []), ...(req.files?.photos || [])]);
            if (err instanceof multer.MulterError) {
                const messages = {
                    LIMIT_FILE_SIZE: 'Photo trop lourde (15 Mo maximum).',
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
    try {
        if (files.length === 0) {
            return res.status(400).json({ error: 'Aucune photo fournie.' });
        }
        if (!req.user.coupleId) {
            removeFiles(files);
            return res.status(400).json({ error: 'Votre compte n\'est rattaché à aucun couple.' });
        }

        const invalid = files.filter(f => !hasImageSignature(f.path));
        if (invalid.length) {
            removeFiles(files);
            return res.status(400).json({ error: `Fichier non reconnu comme image : ${invalid[0].originalname}` });
        }

        let meta = [];
        if (req.body.meta) {
            try {
                meta = JSON.parse(req.body.meta);
                if (!Array.isArray(meta)) meta = [];
            } catch (e) {
                meta = [];
            }
        }
        // Souvenir auquel rattacher les photos (doit appartenir au couple)
        const [ownActs] = await promisePool.query('SELECT id FROM activities WHERE couple_id = ?', [req.user.coupleId]);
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

            let thumb = null;
            if (file.mimetype !== 'image/gif') {
                thumb = await images.makeThumb(file.filename).catch(() => null);
            }

            const [result] = await promisePool.query(
                `INSERT INTO photos (user_id, couple_id, filename, original_name, mime_type, size, caption, taken_at,
                                     thumb_filename, width, height, activity_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [req.user.id, req.user.coupleId, file.filename, String(file.originalname).substring(0, 255),
                    file.mimetype, file.size, caption, takenAt,
                    thumb ? thumb.thumb : (images.available() ? '' : null), thumb?.width || null, thumb?.height || null, activityId]
            );
            created.push({
                id: result.insertId,
                filename: file.filename,
                thumb: thumb?.thumb || null,
                caption,
                taken_at: takenAt,
                activity_id: activityId,
                url: `/uploads/${file.filename}`
            });
        }

        realtime.changed(req.user, 'photos', {
            pushPayload: {
                title: `📸 ${req.user.username}`,
                body: created.length > 1 ? `a ajouté ${created.length} photos à l'album` : 'a ajouté une photo à l\'album',
                url: '/app#album',
                tag: 'photos'
            }
        });

        // Compatibilité avec l'ancien client (une seule photo)
        const first = created[0];
        res.status(201).json({ ...first, photos: created, count: created.length });
    } catch (error) {
        console.error('❌ Erreur lors de l\'upload de la photo:', error);
        removeFiles(files);
        res.status(500).json({ error: 'Erreur serveur lors de l\'enregistrement.' });
    }
});

async function findOwned(req, res) {
    const [rows] = await promisePool.query('SELECT * FROM photos WHERE id = ?', [req.params.id]);
    if (rows.length === 0) {
        res.status(404).json({ error: 'Photo non trouvée.' });
        return null;
    }
    if (!req.user.coupleId || rows[0].couple_id !== req.user.coupleId) {
        res.status(403).json({ error: 'Non autorisé.' });
        return null;
    }
    return rows[0];
}

// Modifier la légende et/ou la date d'une photo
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
                const [a] = await promisePool.query('SELECT id FROM activities WHERE id = ? AND couple_id = ?', [req.body.activityId, req.user.coupleId]);
                activityId = a.length ? a[0].id : null;
            }
        }

        await promisePool.query(
            'UPDATE photos SET caption = ?, taken_at = ?, is_favorite = ?, activity_id = ? WHERE id = ?',
            [caption, takenAt, isFavorite, activityId, photo.id]
        );
        realtime.changed(req.user, 'photos');
        res.json({ id: photo.id, caption, taken_at: takenAt, is_favorite: isFavorite ? 1 : 0, activity_id: activityId });
    } catch (error) {
        console.error('Erreur lors de la modification de la photo:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.delete('/:id', async (req, res) => {
    try {
        const photo = await findOwned(req, res);
        if (!photo) return;

        await promisePool.query('DELETE FROM photos WHERE id = ?', [photo.id]);

        const filePath = path.join(UPLOAD_DIR, path.basename(photo.filename));
        fs.unlink(filePath, () => {});
        images.removeThumb(photo.thumb_filename);
        realtime.changed(req.user, 'photos');

        res.json({ message: 'Photo supprimée.' });
    } catch (error) {
        console.error('Erreur lors de la suppression de la photo:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;
