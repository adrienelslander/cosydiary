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
        const coupleId = req.user.coupleId;

        // Vérifier si la colonne couple_id existe dans la table
        const [columns] = await promisePool.query(
            "SHOW COLUMNS FROM photos LIKE 'couple_id'"
        );
        const hasCoupleIdColumn = columns.length > 0;

        let query, queryParams;

        if (hasCoupleIdColumn && coupleId) {
            // Version v4 avec couple_id
            query = 'SELECT * FROM photos WHERE couple_id = ? ORDER BY created_at DESC';
            queryParams = [coupleId];
        } else {
            // Version v3 sans couple_id - filtrer par user_id et partner_id
            if (partnerId) {
                query = 'SELECT * FROM photos WHERE user_id IN (?, ?) ORDER BY created_at DESC';
                queryParams = [userId, partnerId];
            } else {
                query = 'SELECT * FROM photos WHERE user_id = ? ORDER BY created_at DESC';
                queryParams = [userId];
            }
        }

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
        const coupleId = req.user.coupleId;

        console.log('📸 Upload photo - userId:', userId, 'coupleId:', coupleId);

        // Vérifier si la colonne couple_id existe dans la table
        const [columns] = await promisePool.query(
            "SHOW COLUMNS FROM photos LIKE 'couple_id'"
        );
        const hasCoupleIdColumn = columns.length > 0;

        let query, queryParams;

        if (hasCoupleIdColumn && coupleId) {
            // Version v4 avec couple_id
            query = `
                INSERT INTO photos (user_id, couple_id, filename, original_name, mime_type, size, caption)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `;
            queryParams = [
                userId,
                coupleId,
                req.file.filename,
                req.file.originalname,
                req.file.mimetype,
                req.file.size,
                caption || null
            ];
        } else {
            // Version v3 sans couple_id (ou couple_id absent)
            query = `
                INSERT INTO photos (user_id, filename, original_name, mime_type, size, caption)
                VALUES (?, ?, ?, ?, ?, ?)
            `;
            queryParams = [
                userId,
                req.file.filename,
                req.file.originalname,
                req.file.mimetype,
                req.file.size,
                caption || null
            ];
        }

        const [result] = await promisePool.query(query, queryParams);

        console.log('✅ Photo uploadée avec succès, ID:', result.insertId);

        res.status(201).json({
            id: result.insertId,
            filename: req.file.filename,
            originalName: req.file.originalname,
            caption,
            url: `/uploads/${req.file.filename}`,
            createdAt: new Date()
        });

    } catch (error) {
        console.error('❌ Erreur lors de l\'upload de la photo:', error);

        // Erreur spécifique : couple_id n'existe pas dans la table couples
        if (error.code === 'ER_NO_REFERENCED_ROW_2' && error.sqlMessage.includes('couple_id')) {
            console.error('🚨 PROBLÈME: Le couple_id référencé n\'existe pas dans la table couples');
            console.error('💡 Solution: Exécutez le script fix-couples.sql pour corriger la base de données');

            return res.status(500).json({
                error: 'Erreur de configuration de la base de données. Votre compte couple n\'est pas correctement configuré. Contactez l\'administrateur ou exécutez le script de correction.',
                details: 'Couple ID manquant dans la table couples',
                fix: 'Exécutez: mysql -u cosyuser -p CosyDiary < fix-couples.sql'
            });
        }

        res.status(500).json({ error: 'Erreur serveur: ' + error.message });
    }
});

// Supprimer une photo
router.delete('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const userId = req.user.id;
        const partnerId = req.user.partnerId;
        const coupleId = req.user.coupleId;

        // Récupérer la photo
        const [photos] = await promisePool.query(
            'SELECT * FROM photos WHERE id = ?',
            [id]
        );

        if (photos.length === 0) {
            return res.status(404).json({ error: 'Photo non trouvée.' });
        }

        const photo = photos[0];

        // Vérifier si la colonne couple_id existe
        const [columns] = await promisePool.query(
            "SHOW COLUMNS FROM photos LIKE 'couple_id'"
        );
        const hasCoupleIdColumn = columns.length > 0;

        // Vérifier les permissions
        let isAuthorized = false;

        if (hasCoupleIdColumn && photo.couple_id) {
            // Version v4 : vérifier que la photo appartient au couple
            isAuthorized = (coupleId && photo.couple_id === coupleId);
        } else {
            // Version v3 : vérifier que la photo appartient à l'utilisateur ou au partenaire
            isAuthorized = (photo.user_id === userId || photo.user_id === partnerId);
        }

        if (!isAuthorized) {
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

