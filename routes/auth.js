const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const { v4: uuidv4 } = require('uuid');
const { promisePool } = require('../config/db');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { authenticateToken, generateToken, setAuthCookie } = require('../middleware/auth');
const realtime = require('../lib/realtime');

const AVATAR_DIR = path.join(__dirname, '..', 'public', 'uploads', 'avatars');
const avatarUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp|gif)$/.test(file.mimetype))
});
let sharp = null;
try { sharp = require('sharp'); } catch (e) { sharp = null; }

const SALT_ROUNDS = 12;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// -------------------------------------------------------------
// Limitation simple des tentatives de connexion (anti-bruteforce)
// -------------------------------------------------------------
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

function tooManyAttempts(key) {
    const now = Date.now();
    const entry = attempts.get(key);
    if (!entry || now - entry.first > WINDOW_MS) return false;
    return entry.count >= MAX_ATTEMPTS;
}

function recordFailure(key) {
    const now = Date.now();
    const entry = attempts.get(key);
    if (!entry || now - entry.first > WINDOW_MS) {
        attempts.set(key, { first: now, count: 1 });
    } else {
        entry.count++;
    }
}

setInterval(() => {
    const now = Date.now();
    for (const [k, v] of attempts) if (now - v.first > WINDOW_MS) attempts.delete(k);
}, WINDOW_MS).unref();

// -------------------------------------------------------------
// Helpers
// -------------------------------------------------------------
function newCode() {
    return uuidv4().replace(/-/g, '').substring(0, 8).toUpperCase();
}

function cleanDate(value) {
    if (!value) return null;
    return DATE_RE.test(value) ? value : null;
}

async function buildProfile(userId) {
    const [users] = await promisePool.query(
        `SELECT u.id, u.email, u.username, u.couple_code, u.couple_id, u.partner_id,
                u.birthday, u.bio, u.avatar_url, u.created_at, c.couple_start_date, c.yearly_goal
         FROM users u
         LEFT JOIN couples c ON u.couple_id = c.id
         WHERE u.id = ?`,
        [userId]
    );
    if (users.length === 0) return null;
    const user = users[0];

    let partner = null;
    if (user.partner_id) {
        const [partners] = await promisePool.query(
            'SELECT id, username, email, birthday, bio, avatar_url AS avatarUrl FROM users WHERE id = ?',
            [user.partner_id]
        );
        if (partners.length) partner = partners[0];
    }

    return {
        id: user.id,
        email: user.email,
        username: user.username,
        coupleCode: user.couple_code,
        coupleId: user.couple_id,
        partnerId: user.partner_id,
        partner,
        birthday: user.birthday,
        bio: user.bio,
        avatarUrl: user.avatar_url || null,
        coupleStartDate: user.couple_start_date,
        yearlyGoal: user.yearly_goal || 150,
        createdAt: user.created_at
    };
}

async function sendSession(res, userId, status = 200, message) {
    const profile = await buildProfile(userId);
    const token = generateToken(profile);
    setAuthCookie(res, token);
    res.status(status).json({ message, user: profile, token });
}

// -------------------------------------------------------------
// Inscription
// -------------------------------------------------------------
router.post('/register', async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const username = String(req.body.username || '').trim();
    const { password, confirmPassword } = req.body;

    if (!email || !username || !password || !confirmPassword) {
        return res.status(400).json({ error: 'Tous les champs sont requis.' });
    }
    if (!EMAIL_RE.test(email)) {
        return res.status(400).json({ error: 'Adresse email invalide.' });
    }
    if (username.length > 100) {
        return res.status(400).json({ error: 'Le prénom est trop long.' });
    }
    if (password !== confirmPassword) {
        return res.status(400).json({ error: 'Les mots de passe ne correspondent pas.' });
    }
    if (String(password).length < 8) {
        return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères.' });
    }

    const connection = await promisePool.getConnection();
    try {
        await connection.beginTransaction();

        const [existing] = await connection.query('SELECT id FROM users WHERE email = ?', [email]);
        if (existing.length > 0) {
            await connection.rollback();
            return res.status(409).json({ error: 'Cet email est déjà utilisé.' });
        }

        const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
        const coupleCode = newCode();

        const [coupleResult] = await connection.query(
            'INSERT INTO couples (couple_code) VALUES (?)',
            [coupleCode]
        );
        const [result] = await connection.query(
            'INSERT INTO users (email, username, password_hash, couple_code, couple_id) VALUES (?, ?, ?, ?, ?)',
            [email, username, passwordHash, coupleCode, coupleResult.insertId]
        );

        await connection.commit();
        await sendSession(res, result.insertId, 201, 'Compte créé avec succès !');
    } catch (error) {
        await connection.rollback();
        console.error('Erreur lors de l\'inscription:', error);
        res.status(500).json({ error: 'Erreur serveur lors de l\'inscription.' });
    } finally {
        connection.release();
    }
});

// -------------------------------------------------------------
// Connexion
// -------------------------------------------------------------
router.post('/login', async (req, res) => {
    try {
        const email = String(req.body.email || '').trim().toLowerCase();
        const { password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ error: 'Email et mot de passe requis.' });
        }

        const key = `${req.ip}|${email}`;
        if (tooManyAttempts(key)) {
            return res.status(429).json({ error: 'Trop de tentatives. Réessayez dans quelques minutes.' });
        }

        const [users] = await promisePool.query(
            'SELECT id, password_hash FROM users WHERE email = ?',
            [email]
        );

        const isValid = users.length > 0 && await bcrypt.compare(String(password), users[0].password_hash);
        if (!isValid) {
            recordFailure(key);
            return res.status(401).json({ error: 'Email ou mot de passe incorrect.' });
        }

        attempts.delete(key);
        await sendSession(res, users[0].id, 200, 'Connexion réussie !');
    } catch (error) {
        console.error('Erreur lors de la connexion:', error);
        res.status(500).json({ error: 'Erreur serveur lors de la connexion.' });
    }
});

// Déconnexion
router.post('/logout', (req, res) => {
    res.clearCookie('token');
    res.json({ message: 'Déconnexion réussie.' });
});

// -------------------------------------------------------------
// Routes authentifiées
// -------------------------------------------------------------

// Profil (renvoie aussi un token rafraîchi, toujours synchronisé avec la base)
router.get('/me', authenticateToken, async (req, res) => {
    try {
        const profile = await buildProfile(req.user.id);
        if (!profile) return res.status(404).json({ error: 'Utilisateur non trouvé.' });
        const token = generateToken(profile);
        setAuthCookie(res, token);
        res.json({ user: profile, token });
    } catch (error) {
        console.error('Erreur lors de la récupération du profil:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Lier un partenaire avec son code
router.post('/link-partner', authenticateToken, async (req, res) => {
    const coupleCode = String(req.body.coupleCode || '').trim().toUpperCase();
    if (!coupleCode) {
        return res.status(400).json({ error: 'Code de couple requis.' });
    }

    const connection = await promisePool.getConnection();
    try {
        await connection.beginTransaction();

        const [partners] = await connection.query(
            'SELECT id, username, partner_id, couple_id FROM users WHERE couple_code = ? AND id != ? FOR UPDATE',
            [coupleCode, req.user.id]
        );
        if (partners.length === 0) {
            await connection.rollback();
            return res.status(404).json({ error: 'Aucun utilisateur trouvé avec ce code.' });
        }
        const partner = partners[0];

        if (partner.partner_id) {
            await connection.rollback();
            return res.status(400).json({ error: 'Cet utilisateur est déjà lié à un partenaire.' });
        }

        const [me] = await connection.query(
            'SELECT partner_id, couple_id FROM users WHERE id = ? FOR UPDATE',
            [req.user.id]
        );
        if (me[0]?.partner_id) {
            await connection.rollback();
            return res.status(400).json({ error: 'Vous êtes déjà lié à un partenaire.' });
        }

        let targetCoupleId = partner.couple_id;
        if (!targetCoupleId) {
            const [c] = await connection.query('INSERT INTO couples (couple_code) VALUES (?)', [coupleCode]);
            targetCoupleId = c.insertId;
            await connection.query('UPDATE users SET couple_id = ? WHERE id = ?', [targetCoupleId, partner.id]);
        }
        const oldCoupleId = me[0]?.couple_id;

        // On rapatrie les souvenirs déjà créés par l'utilisateur dans le couple commun
        // (auparavant ils étaient supprimés en cascade !)
        if (oldCoupleId && oldCoupleId !== targetCoupleId) {
            for (const t of ['activities', 'messages', 'photos', 'special_dates', 'wishes']) {
                await connection.query(`UPDATE \`${t}\` SET couple_id = ? WHERE couple_id = ?`, [targetCoupleId, oldCoupleId]);
            }
            const [old] = await connection.query('SELECT couple_start_date FROM couples WHERE id = ?', [oldCoupleId]);
            if (old[0]?.couple_start_date) {
                await connection.query(
                    'UPDATE couples SET couple_start_date = COALESCE(couple_start_date, ?) WHERE id = ?',
                    [old[0].couple_start_date, targetCoupleId]
                );
            }
        }

        await connection.query('UPDATE users SET partner_id = ?, couple_id = ? WHERE id = ?', [partner.id, targetCoupleId, req.user.id]);
        await connection.query('UPDATE users SET partner_id = ? WHERE id = ?', [req.user.id, partner.id]);

        if (oldCoupleId && oldCoupleId !== targetCoupleId) {
            const [stillUsed] = await connection.query('SELECT id FROM users WHERE couple_id = ?', [oldCoupleId]);
            if (stillUsed.length === 0) {
                await connection.query('DELETE FROM couples WHERE id = ?', [oldCoupleId]);
            }
        }

        await connection.commit();

        // Prévenir le partenaire en temps réel s'il est connecté
        req.app.get('io')?.to(`user:${partner.id}`).emit('partner-linked', { partnerId: req.user.id, partnerName: req.user.username });

        await sendSession(res, req.user.id, 200, 'Partenaire lié avec succès !');
    } catch (error) {
        await connection.rollback();
        console.error('Erreur lors de la liaison du partenaire:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    } finally {
        connection.release();
    }
});

// Mettre à jour le profil (+ paramètres du couple)
router.put('/profile', authenticateToken, async (req, res) => {
    const username = String(req.body.username || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const { birthday, bio } = req.body;

    if (!username || !email) {
        return res.status(400).json({ error: 'Prénom et email requis.' });
    }
    if (!EMAIL_RE.test(email)) {
        return res.status(400).json({ error: 'Adresse email invalide.' });
    }

    const connection = await promisePool.getConnection();
    try {
        await connection.beginTransaction();

        const [existing] = await connection.query(
            'SELECT id FROM users WHERE email = ? AND id != ?',
            [email, req.user.id]
        );
        if (existing.length > 0) {
            await connection.rollback();
            return res.status(409).json({ error: 'Cet email est déjà utilisé.' });
        }

        await connection.query(
            'UPDATE users SET username = ?, email = ?, birthday = ?, bio = ? WHERE id = ?',
            [username.substring(0, 100), email, cleanDate(birthday), bio ? String(bio).substring(0, 2000) : null, req.user.id]
        );

        if (req.user.coupleId) {
            if (Object.prototype.hasOwnProperty.call(req.body, 'coupleStartDate')) {
                await connection.query(
                    'UPDATE couples SET couple_start_date = ? WHERE id = ?',
                    [cleanDate(req.body.coupleStartDate), req.user.coupleId]
                );
            }
            if (req.body.yearlyGoal !== undefined) {
                const goal = Math.max(1, Math.min(9999, parseInt(req.body.yearlyGoal, 10) || 150));
                await connection.query('UPDATE couples SET yearly_goal = ? WHERE id = ?', [goal, req.user.coupleId]);
            }
        }

        await connection.commit();
        realtime.changed(req.user, 'profile');
        await sendSession(res, req.user.id, 200, 'Profil mis à jour avec succès.');
    } catch (error) {
        await connection.rollback();
        console.error('Erreur lors de la mise à jour du profil:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    } finally {
        connection.release();
    }
});

// Photo de profil
function removeAvatarFile(url) {
    if (url && url.startsWith('/uploads/avatars/')) {
        fs.unlink(path.join(AVATAR_DIR, path.basename(url)), () => {});
    }
}

router.post('/avatar', authenticateToken, avatarUpload.single('avatar'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'Choisissez une image (JPG, PNG, WebP).' });
        fs.mkdirSync(AVATAR_DIR, { recursive: true });
        const base = `${req.user.id}-${crypto.randomBytes(5).toString('hex')}`;
        let filename;
        if (sharp) {
            filename = `${base}.webp`;
            await sharp(req.file.buffer, { failOn: 'none' }).rotate()
                .resize(320, 320, { fit: 'cover', position: 'attention' })
                .webp({ quality: 82 })
                .toFile(path.join(AVATAR_DIR, filename));
        } else {
            const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }[req.file.mimetype];
            const b = req.file.buffer;
            const valid = (b[0] === 0xFF && b[1] === 0xD8) || b.slice(1, 4).toString() === 'PNG' ||
                b.slice(0, 4).toString() === 'GIF8' || b.slice(8, 12).toString() === 'WEBP';
            if (!valid) return res.status(400).json({ error: 'Fichier non reconnu comme image.' });
            filename = base + ext;
            fs.writeFileSync(path.join(AVATAR_DIR, filename), b);
        }
        const [old] = await promisePool.query('SELECT avatar_url FROM users WHERE id = ?', [req.user.id]);
        await promisePool.query('UPDATE users SET avatar_url = ? WHERE id = ?', [`/uploads/avatars/${filename}`, req.user.id]);
        removeAvatarFile(old[0]?.avatar_url);
        realtime.changed(req.user, 'profile');
        await sendSession(res, req.user.id, 200, 'Photo de profil mise à jour.');
    } catch (error) {
        console.error('Erreur avatar:', error);
        res.status(500).json({ error: 'Impossible d\'enregistrer la photo.' });
    }
});

router.delete('/avatar', authenticateToken, async (req, res) => {
    try {
        const [old] = await promisePool.query('SELECT avatar_url FROM users WHERE id = ?', [req.user.id]);
        await promisePool.query('UPDATE users SET avatar_url = NULL WHERE id = ?', [req.user.id]);
        removeAvatarFile(old[0]?.avatar_url);
        realtime.changed(req.user, 'profile');
        await sendSession(res, req.user.id, 200, 'Photo de profil retirée.');
    } catch (error) {
        console.error('Erreur avatar:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Changer le mot de passe
router.post('/change-password', authenticateToken, async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body;

        if (!currentPassword || !newPassword) {
            return res.status(400).json({ error: 'Les deux mots de passe sont requis.' });
        }
        if (String(newPassword).length < 8) {
            return res.status(400).json({ error: 'Le nouveau mot de passe doit contenir au moins 8 caractères.' });
        }

        const [users] = await promisePool.query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
        if (users.length === 0) {
            return res.status(404).json({ error: 'Utilisateur non trouvé.' });
        }

        const isValid = await bcrypt.compare(String(currentPassword), users[0].password_hash);
        if (!isValid) {
            return res.status(400).json({ error: 'Mot de passe actuel incorrect.' });
        }

        const newHash = await bcrypt.hash(String(newPassword), SALT_ROUNDS);
        await promisePool.query('UPDATE users SET password_hash = ? WHERE id = ?', [newHash, req.user.id]);

        res.json({ message: 'Mot de passe changé avec succès.' });
    } catch (error) {
        console.error('Erreur lors du changement de mot de passe:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Délier le partenaire
// Les souvenirs restent dans le couple d'origine (celui dont le code a servi à se lier) :
// si vous vous reliez plus tard avec le même code, vous les retrouvez.
router.post('/unlink-partner', authenticateToken, async (req, res) => {
    const connection = await promisePool.getConnection();
    try {
        await connection.beginTransaction();

        const partnerId = req.user.partnerId;
        if (!partnerId) {
            await connection.rollback();
            return res.status(400).json({ error: 'Aucun partenaire lié.' });
        }

        const [rows] = await connection.query(
            `SELECT u.id, u.couple_code AS user_code, c.couple_code AS couple_code
             FROM users u LEFT JOIN couples c ON c.id = u.couple_id
             WHERE u.id IN (?, ?)`,
            [req.user.id, partnerId]
        );

        await connection.query('UPDATE users SET partner_id = NULL WHERE id IN (?, ?)', [req.user.id, partnerId]);

        // Celui dont le code n'est PAS celui du couple repart avec un nouveau couple vide
        const leaver = rows.find(r => r.user_code !== r.couple_code) || rows.find(r => r.id === req.user.id);
        if (leaver) {
            let code = leaver.user_code;
            const [taken] = await connection.query('SELECT id FROM couples WHERE couple_code = ?', [code || '']);
            if (!code || taken.length) code = newCode();
            const [c] = await connection.query('INSERT INTO couples (couple_code) VALUES (?)', [code]);
            await connection.query('UPDATE users SET couple_id = ? WHERE id = ?', [c.insertId, leaver.id]);
        }

        await connection.commit();
        req.app.get('io')?.to(`user:${partnerId}`).emit('partner-unlinked', {});
        await sendSession(res, req.user.id, 200, 'Partenaire délié.');
    } catch (error) {
        await connection.rollback();
        console.error('Erreur lors du déliage du partenaire:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    } finally {
        connection.release();
    }
});

module.exports = router;
