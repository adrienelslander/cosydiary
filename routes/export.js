/**
 * Export complet des données du couple : une archive .zip contenant
 * toutes les données (JSON lisible) et toutes les photos originales.
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const { ZipArchive } = require('archiver');
const router = express.Router();
const { promisePool, localDate } = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const { UPLOAD_DIR } = require('../lib/images');

router.use(authenticateToken);

router.get('/', async (req, res) => {
    const coupleId = req.user.coupleId;
    if (!coupleId) return res.status(400).json({ error: 'Aucun couple associé.' });

    try {
        const q = (sql, params = [coupleId]) => promisePool.query(sql, params).then(r => r[0]);
        const [users, couple, activities, photos, messages, dates, wishes, films, answers, moods] = await Promise.all([
            q('SELECT id, username, email, birthday, bio, created_at FROM users WHERE couple_id = ?'),
            q('SELECT couple_start_date, yearly_goal, created_at FROM couples WHERE id = ?'),
            q('SELECT a.id, a.activite AS titre, a.date, a.heure, a.lieu, a.category AS categorie, a.mood AS coup_de_coeur, a.ressenti, u.username AS auteur, a.created_at FROM activities a LEFT JOIN users u ON u.id = a.user_id WHERE a.couple_id = ? AND a.deleted_at IS NULL ORDER BY a.date'),
            q('SELECT p.id, p.filename, p.original_name, p.caption AS legende, p.taken_at AS date_photo, p.created_at AS ajoutee_le, p.is_favorite AS favori, p.activity_id AS souvenir_id, u.username AS auteur FROM photos p LEFT JOIN users u ON u.id = p.user_id WHERE p.couple_id = ? AND p.deleted_at IS NULL ORDER BY COALESCE(p.taken_at, p.created_at), p.id'),
            q("SELECT m.created_at AS date, u.username AS auteur, m.kind AS type, m.content AS message, m.attachment AS fichier FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.couple_id = ? ORDER BY m.id"),
            q('SELECT title AS titre, date, type, recurring AS annuel, notes FROM special_dates WHERE couple_id = ? AND deleted_at IS NULL ORDER BY date'),
            q('SELECT title AS titre, notes, category AS categorie, done AS realisee, done_at AS realisee_le, created_at FROM wishes WHERE couple_id = ? AND deleted_at IS NULL ORDER BY created_at'),
            q('SELECT f.title AS titre, f.year AS annee, f.watched AS vu, f.watched_at AS vu_le, f.created_at FROM films f WHERE f.couple_id = ? AND f.deleted_at IS NULL ORDER BY f.created_at'),
            q('SELECT a.day AS jour, a.question, u.username AS auteur, a.answer AS reponse FROM question_answers a JOIN users u ON u.id = a.user_id WHERE a.couple_id = ? ORDER BY a.day'),
            q('SELECT m.created_at AS date, u.username AS auteur, m.mood AS humeur FROM moods m JOIN users u ON u.id = m.user_id WHERE m.couple_id = ? ORDER BY m.id')
        ]);

        const stamp = localDate(new Date());
        const archiveName = (p) => {
            const day = p.date_photo || (p.ajoutee_le ? localDate(p.ajoutee_le) : 'sans-date');
            return `photos/${day}_${path.basename(p.filename)}`;
        };
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="cosy-diary-${stamp}.zip"`);

        const archive = new ZipArchive({ zlib: { level: 1 } });
        archive.on('error', (err) => {
            console.error('Erreur export:', err);
            res.destroy(err);
        });
        archive.pipe(res);

        const data = {
            exporte_le: new Date().toISOString(),
            couple: couple[0] || null,
            partenaires: users,
            souvenirs: activities,
            photos: photos.map(p => ({ ...p, fichier: archiveName(p) })),
            dates_importantes: dates,
            envies: wishes,
            films,
            questions_du_jour: answers,
            humeurs: moods,
            messages: messages.map(m => ({ ...m, fichier: m.fichier ? `vocaux/${path.basename(m.fichier)}` : undefined }))
        };
        archive.append(JSON.stringify(data, null, 2), { name: 'cosy-diary.json' });
        archive.append(
            'Export Cosy Diary\n\n- cosy-diary.json : toutes vos données (souvenirs, messages, dates, envies…)\n- photos/ : vos photos originales\n- vocaux/ : vos messages vocaux\n',
            { name: 'LISEZ-MOI.txt' }
        );

        for (const p of photos) {
            const file = path.join(UPLOAD_DIR, path.basename(p.filename));
            if (fs.existsSync(file)) {
                archive.file(file, { name: archiveName(p), store: true });
            }
        }
        for (const m of messages) {
            if (!m.fichier) continue;
            const file = path.join(UPLOAD_DIR, 'voice', path.basename(m.fichier));
            if (fs.existsSync(file)) archive.file(file, { name: `vocaux/${path.basename(m.fichier)}`, store: true });
        }
        await archive.finalize();
    } catch (error) {
        console.error('Erreur export:', error);
        if (!res.headersSent) res.status(500).json({ error: 'Erreur lors de l\'export.' });
    }
});

module.exports = router;
