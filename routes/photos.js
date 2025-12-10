const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { promisePool } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');

// Configuration de multer pour l'upload
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const uploadDir = path.join(__dirname, '..', 'public', 'uploads');
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, uniqueSuffix + path.extname(file.originalname));
    }
});

const fileFilter = (req, file, cb) => {
    const allowedTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (allowedTypes.includes(file.mimetype)) {
        cb(null, true);
    } else {
        cb(new Error('Type de fichier non autorisé. Utilisez JPG, PNG, GIF ou WebP.'), false);
    }
};

const upload = multer({
    storage,
    fileFilter,
    limits: {
        fileSize: 10 * 1024 * 1024 // 10MB max
    }
});

// Toutes les routes sont protégées
router.use(authenticateToken);

// Obtenir toutes les photos du couple
router.get('/', async (req, res) => {
    try {
        const userId = req.user.id;
        const partnerId = req.user.partnerId;

        let query = 'SELECT * FROM photos WHERE user_id = ?';
        const queryParams = [userId];

        if (partnerId) {
            query = 'SELECT * FROM photos WHERE user_id IN (?, ?)';
            queryParams.push(partnerId);
        }

        query += ' ORDER BY created_at DESC';

        const [photos] = await promisePool.query(query, queryParams);
        res.json(photos);

    } catch (error) {
        console.error('Erreur lors de la récupération des photos:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Upload une photo
router.post('/', upload.single('photo'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'Aucune photo fournie.' });
        }

        const { caption } = req.body;
        const userId = req.user.id;

        const query = `
            INSERT INTO photos (user_id, filename, original_name, mime_type, size, caption)
            VALUES (?, ?, ?, ?, ?, ?)
        `;

        const [result] = await promisePool.query(query, [
            userId,
            req.file.filename,
            req.file.originalname,
            req.file.mimetype,
            req.file.size,
            caption || null
        ]);

        res.status(201).json({
            id: result.insertId,
            filename: req.file.filename,
            originalName: req.file.originalname,
            caption,
            url: `/uploads/${req.file.filename}`,
            createdAt: new Date()
        });

    } catch (error) {
        console.error('Erreur lors de l\'upload de la photo:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Supprimer une photo
router.delete('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.user.id;
        const partnerId = req.user.partnerId;

        // Vérifier que la photo appartient à l'utilisateur ou au partenaire
        const [photos] = await promisePool.query(
            'SELECT * FROM photos WHERE id = ?',
            [id]
        );

        if (photos.length === 0) {
            return res.status(404).json({ error: 'Photo non trouvée.' });
        }

        const photo = photos[0];

        if (photo.user_id !== userId && photo.user_id !== partnerId) {
            return res.status(403).json({ error: 'Non autorisé.' });
        }

        // Supprimer le fichier
        const filePath = path.join(__dirname, '..', 'public', 'uploads', photo.filename);
        if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }

        // Supprimer de la base de données
        await promisePool.query('DELETE FROM photos WHERE id = ?', [id]);

        res.json({ message: 'Photo supprimée.' });

    } catch (error) {
        console.error('Erreur lors de la suppression de la photo:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;

