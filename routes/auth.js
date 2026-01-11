const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const { v4: uuidv4 } = require('uuid');
const { promisePool } = require('../config/db');
const { generateToken } = require('../middleware/auth');

const SALT_ROUNDS = 12;

// Inscription
router.post('/register', async (req, res) => {
    const connection = await promisePool.getConnection();
    try {
        await connection.beginTransaction();

        const { email, username, password, confirmPassword } = req.body;

        // Validations
        if (!email || !username || !password || !confirmPassword) {
            await connection.rollback();
            return res.status(400).json({ error: 'Tous les champs sont requis.' });
        }

        if (password !== confirmPassword) {
            await connection.rollback();
            return res.status(400).json({ error: 'Les mots de passe ne correspondent pas.' });
        }

        if (password.length < 8) {
            await connection.rollback();
            return res.status(400).json({ error: 'Le mot de passe doit contenir au moins 8 caractères.' });
        }

        // Vérifier si l'email existe déjà
        const [existingUsers] = await connection.query(
            'SELECT id FROM users WHERE email = ?',
            [email.toLowerCase()]
        );

        if (existingUsers.length > 0) {
            await connection.rollback();
            return res.status(409).json({ error: 'Cet email est déjà utilisé.' });
        }

        // Hasher le mot de passe
        const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

        // Générer un code de couple unique
        const coupleCode = uuidv4().substring(0, 8).toUpperCase();

        // Créer le couple
        const [coupleResult] = await connection.query(
            'INSERT INTO couples (couple_code) VALUES (?)',
            [coupleCode]
        );

        const coupleId = coupleResult.insertId;

        // Créer l'utilisateur
        const [result] = await connection.query(
            'INSERT INTO users (email, username, password_hash, couple_code, couple_id) VALUES (?, ?, ?, ?, ?)',
            [email.toLowerCase(), username, passwordHash, coupleCode, coupleId]
        );

        await connection.commit();

        const user = {
            id: result.insertId,
            email: email.toLowerCase(),
            username,
            couple_code: coupleCode,
            couple_id: coupleId,
            partner_id: null
        };

        const token = generateToken(user);

        res.cookie('token', token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'strict',
            maxAge: 7 * 24 * 60 * 60 * 1000 // 7 jours
        });

        res.status(201).json({
            message: 'Compte créé avec succès !',
            user: {
                id: user.id,
                email: user.email,
                username: user.username,
                coupleCode: user.couple_code,
                coupleId: user.couple_id
            },
            token
        });

    } catch (error) {
        await connection.rollback();
        console.error('Erreur lors de l\'inscription:', error);
        res.status(500).json({ error: 'Erreur serveur lors de l\'inscription.' });
    } finally {
        connection.release();
    }
});

// Connexion
router.post('/login', async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({ error: 'Email et mot de passe requis.' });
        }

        // Récupérer l'utilisateur
        const [users] = await promisePool.query(
            'SELECT * FROM users WHERE email = ?',
            [email.toLowerCase()]
        );

        if (users.length === 0) {
            return res.status(401).json({ error: 'Email ou mot de passe incorrect.' });
        }

        const user = users[0];

        // Vérifier le mot de passe
        const isValid = await bcrypt.compare(password, user.password_hash);

        if (!isValid) {
            return res.status(401).json({ error: 'Email ou mot de passe incorrect.' });
        }

        // Récupérer les infos du partenaire si lié
        let partner = null;
        if (user.partner_id) {
            const [partners] = await promisePool.query(
                'SELECT id, username, email FROM users WHERE id = ?',
                [user.partner_id]
            );
            if (partners.length > 0) {
                partner = partners[0];
            }
        }

        const token = generateToken(user);

        res.cookie('token', token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'strict',
            maxAge: 7 * 24 * 60 * 60 * 1000
        });

        res.json({
            message: 'Connexion réussie !',
            user: {
                id: user.id,
                email: user.email,
                username: user.username,
                coupleCode: user.couple_code,
                partnerId: user.partner_id,
                partner
            },
            token
        });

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

// Obtenir le profil utilisateur
router.get('/me', async (req, res) => {
    try {
        const token = req.cookies?.token || req.headers.authorization?.split(' ')[1];

        if (!token) {
            return res.status(401).json({ error: 'Non authentifié.' });
        }

        const jwt = require('jsonwebtoken');
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'votre_secret_jwt_tres_securise');

        const [users] = await promisePool.query(
            `SELECT u.id, u.email, u.username, u.couple_code, u.couple_id, u.partner_id, 
                    u.birthday, u.bio, u.created_at, c.couple_start_date
             FROM users u
             LEFT JOIN couples c ON u.couple_id = c.id
             WHERE u.id = ?`,
            [decoded.id]
        );

        if (users.length === 0) {
            return res.status(404).json({ error: 'Utilisateur non trouvé.' });
        }

        const user = users[0];

        // Récupérer les infos du partenaire
        let partner = null;
        if (user.partner_id) {
            const [partners] = await promisePool.query(
                'SELECT id, username, email, birthday FROM users WHERE id = ?',
                [user.partner_id]
            );
            if (partners.length > 0) {
                partner = {
                    id: partners[0].id,
                    username: partners[0].username,
                    email: partners[0].email,
                    birthday: partners[0].birthday
                };
            }
        }

        res.json({
            user: {
                id: user.id,
                email: user.email,
                username: user.username,
                coupleCode: user.couple_code,
                coupleId: user.couple_id,
                partnerId: user.partner_id,
                partner,
                birthday: user.birthday,
                coupleStartDate: user.couple_start_date,
                bio: user.bio,
                createdAt: user.created_at
            }
        });

    } catch (error) {
        console.error('Erreur lors de la récupération du profil:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Lier un partenaire avec un code de couple
router.post('/link-partner', async (req, res) => {
    const connection = await promisePool.getConnection();
    try {
        await connection.beginTransaction();

        const token = req.cookies?.token || req.headers.authorization?.split(' ')[1];

        if (!token) {
            await connection.rollback();
            return res.status(401).json({ error: 'Non authentifié.' });
        }

        const jwt = require('jsonwebtoken');
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'votre_secret_jwt_tres_securise');

        const { coupleCode } = req.body;

        if (!coupleCode) {
            await connection.rollback();
            return res.status(400).json({ error: 'Code de couple requis.' });
        }

        // Trouver le partenaire avec ce code
        const [partners] = await connection.query(
            'SELECT id, username, email, partner_id, couple_id FROM users WHERE couple_code = ? AND id != ?',
            [coupleCode.toUpperCase(), decoded.id]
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

        // Vérifier si l'utilisateur actuel est déjà lié
        const [currentUsers] = await connection.query(
            'SELECT partner_id, couple_id FROM users WHERE id = ?',
            [decoded.id]
        );

        if (currentUsers[0]?.partner_id) {
            await connection.rollback();
            return res.status(400).json({ error: 'Vous êtes déjà lié à un partenaire.' });
        }

        const currentUser = currentUsers[0];

        // Fusionner les couples : utiliser le couple du partenaire et supprimer le couple actuel
        const targetCoupleId = partner.couple_id;
        const oldCoupleId = currentUser.couple_id;

        // Mettre à jour l'utilisateur actuel pour rejoindre le couple du partenaire
        await connection.query(
            'UPDATE users SET partner_id = ?, couple_id = ? WHERE id = ?',
            [partner.id, targetCoupleId, decoded.id]
        );

        // Lier le partenaire à l'utilisateur actuel
        await connection.query(
            'UPDATE users SET partner_id = ? WHERE id = ?',
            [decoded.id, partner.id]
        );

        // Supprimer l'ancien couple de l'utilisateur actuel (cascade supprimera les données associées)
        if (oldCoupleId && oldCoupleId !== targetCoupleId) {
            await connection.query(
                'DELETE FROM couples WHERE id = ?',
                [oldCoupleId]
            );
        }

        await connection.commit();

        // Récupérer les infos mises à jour de l'utilisateur
        const [updatedUsers] = await promisePool.query(
            'SELECT id, email, username, couple_code, partner_id, couple_id FROM users WHERE id = ?',
            [decoded.id]
        );

        const updatedUser = updatedUsers[0];

        // Générer un nouveau token avec le partnerId et coupleId mis à jour
        const newToken = generateToken(updatedUser);

        res.json({
            message: 'Partenaire lié avec succès !',
            token: newToken,
            user: {
                id: updatedUser.id,
                email: updatedUser.email,
                username: updatedUser.username,
                coupleCode: updatedUser.couple_code,
                coupleId: updatedUser.couple_id,
                partnerId: updatedUser.partner_id,
                partner: {
                    id: partner.id,
                    username: partner.username,
                    email: partner.email
                }
            },
            partner: {
                id: partner.id,
                username: partner.username,
                email: partner.email
            }
        });

    } catch (error) {
        await connection.rollback();
        console.error('Erreur lors de la liaison du partenaire:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    } finally {
        connection.release();
    }
});

// Mettre à jour le profil
router.put('/profile', async (req, res) => {
    const connection = await promisePool.getConnection();
    try {
        await connection.beginTransaction();

        const token = req.cookies?.token || req.headers.authorization?.split(' ')[1];

        if (!token) {
            await connection.rollback();
            return res.status(401).json({ error: 'Non authentifié.' });
        }

        const jwt = require('jsonwebtoken');
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'votre_secret_jwt_tres_securise');

        const { username, email, birthday, coupleStartDate, bio } = req.body;

        if (!username || !email) {
            await connection.rollback();
            return res.status(400).json({ error: 'Nom et email requis.' });
        }

        // Vérifier si l'email est déjà utilisé par quelqu'un d'autre
        const [existingUsers] = await connection.query(
            'SELECT id FROM users WHERE email = ? AND id != ?',
            [email.toLowerCase(), decoded.id]
        );

        if (existingUsers.length > 0) {
            await connection.rollback();
            return res.status(409).json({ error: 'Cet email est déjà utilisé.' });
        }

        // Mettre à jour le profil de l'utilisateur
        await connection.query(
            `UPDATE users SET 
                username = ?, 
                email = ?, 
                birthday = ?,
                bio = ?
            WHERE id = ?`,
            [username, email.toLowerCase(), birthday || null, bio || null, decoded.id]
        );

        // Si une date d'anniversaire de couple est définie, la mettre à jour dans la table couples
        if (coupleStartDate) {
            const [currentUser] = await connection.query(
                'SELECT couple_id FROM users WHERE id = ?',
                [decoded.id]
            );

            if (currentUser[0]?.couple_id) {
                await connection.query(
                    'UPDATE couples SET couple_start_date = ? WHERE id = ?',
                    [coupleStartDate, currentUser[0].couple_id]
                );
            }
        }

        await connection.commit();

        res.json({ message: 'Profil mis à jour avec succès.' });

    } catch (error) {
        await connection.rollback();
        console.error('Erreur lors de la mise à jour du profil:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    } finally {
        connection.release();
    }
});

// Changer le mot de passe
router.post('/change-password', async (req, res) => {
    try {
        const token = req.cookies?.token || req.headers.authorization?.split(' ')[1];

        if (!token) {
            return res.status(401).json({ error: 'Non authentifié.' });
        }

        const jwt = require('jsonwebtoken');
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'votre_secret_jwt_tres_securise');

        const { currentPassword, newPassword } = req.body;

        if (!currentPassword || !newPassword) {
            return res.status(400).json({ error: 'Les deux mots de passe sont requis.' });
        }

        if (newPassword.length < 8) {
            return res.status(400).json({ error: 'Le nouveau mot de passe doit contenir au moins 8 caractères.' });
        }

        // Récupérer l'utilisateur
        const [users] = await promisePool.query(
            'SELECT password_hash FROM users WHERE id = ?',
            [decoded.id]
        );

        if (users.length === 0) {
            return res.status(404).json({ error: 'Utilisateur non trouvé.' });
        }

        // Vérifier le mot de passe actuel
        const isValid = await bcrypt.compare(currentPassword, users[0].password_hash);

        if (!isValid) {
            return res.status(401).json({ error: 'Mot de passe actuel incorrect.' });
        }

        // Hasher et mettre à jour le nouveau mot de passe
        const newHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
        await promisePool.query(
            'UPDATE users SET password_hash = ? WHERE id = ?',
            [newHash, decoded.id]
        );

        res.json({ message: 'Mot de passe changé avec succès.' });

    } catch (error) {
        console.error('Erreur lors du changement de mot de passe:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Délier le partenaire
router.post('/unlink-partner', async (req, res) => {
    try {
        const token = req.cookies?.token || req.headers.authorization?.split(' ')[1];

        if (!token) {
            return res.status(401).json({ error: 'Non authentifié.' });
        }

        const jwt = require('jsonwebtoken');
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'votre_secret_jwt_tres_securise');

        // Récupérer l'utilisateur et son partenaire
        const [users] = await promisePool.query(
            'SELECT partner_id FROM users WHERE id = ?',
            [decoded.id]
        );

        if (users.length === 0) {
            return res.status(404).json({ error: 'Utilisateur non trouvé.' });
        }

        const partnerId = users[0].partner_id;

        // Délier les deux utilisateurs
        await promisePool.query(
            'UPDATE users SET partner_id = NULL WHERE id = ?',
            [decoded.id]
        );

        if (partnerId) {
            await promisePool.query(
                'UPDATE users SET partner_id = NULL WHERE id = ?',
                [partnerId]
            );
        }

        res.json({ message: 'Partenaire délié avec succès.' });

    } catch (error) {
        console.error('Erreur lors du déliage du partenaire:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

module.exports = router;

