const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { promisePool } = require('../config/db');
const {
    authenticateToken, generateToken, setAuthCookie, clearAuthCookie, loadUser, publicBase
} = require('../middleware/auth');
const realtime = require('../lib/realtime');
const push = require('../lib/push');
const mailer = require('../lib/mailer');
const twofa = require('../lib/twofactor');
const { rateLimit } = require('../lib/ratelimit');
const { findPartner, giveOwnCouple, copyCoupleData, newCode, COUPLE_TABLES } = require('../lib/couple');
const images = require('../lib/images');
const { UPLOAD_DIR } = images;
const { stripJpegLocation } = require('../lib/privacy');

const SALT_ROUNDS = 12;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;
// Empreinte factice : un email inconnu prend autant de temps qu'un mauvais mot de passe
const DUMMY_HASH = bcrypt.hashSync('cosy-diary-compte-inexistant', SALT_ROUNDS);
const passwordError = (p) => {
    const v = String(p || '');
    if (v.length < PASSWORD_MIN) return `Le mot de passe doit contenir au moins ${PASSWORD_MIN} caractères.`;
    if (v.length > PASSWORD_MAX) return `Le mot de passe ne doit pas dépasser ${PASSWORD_MAX} caractères.`;
    return null;
};
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const AVATAR_DIR = path.join(UPLOAD_DIR, 'avatars');

let sharp = null;
try { sharp = require('sharp'); } catch (e) { sharp = null; }

const avatarUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp|gif)$/.test(file.mimetype))
});

// -------------------------------------------------------------
// Limites de débit
// -------------------------------------------------------------
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, max: 10,
    key: (req) => `${req.ip}|${String(req.body?.email || '').toLowerCase()}`,
    message: 'Trop de tentatives. Réessayez dans quelques minutes.'
});
// En plus : beaucoup d'emails différents depuis une même connexion (essais en masse)
const loginIpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 40, key: (req) => req.ip, message: 'Trop de tentatives depuis cette connexion. Réessayez dans quelques minutes.' });
const codeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 30, key: (req) => req.ip, message: 'Trop d\'essais. Réessayez dans quelques minutes.' });
const resendLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 8, key: (req) => req.ip, message: 'Trop d\'envois. Réessayez dans quelques minutes.' });
const deleteLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 5, message: 'Trop de tentatives. Réessayez dans quelques minutes.' });
const registerLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 5, key: (req) => req.ip, message: 'Trop d\'inscriptions depuis cette connexion. Réessayez plus tard.' });
const linkLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 10, message: 'Trop de demandes de liaison. Réessayez dans une heure.' });
const forgotLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 5, key: (req) => req.ip, message: 'Trop de demandes. Réessayez plus tard.' });

// -------------------------------------------------------------
// Helpers
// -------------------------------------------------------------
const cleanDate = (v) => (v && DATE_RE.test(v) ? v : null);
const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');

/** Mode d'inscription : 'invite' (défaut), 'open' ou 'closed'. Le tout premier compte est toujours autorisé. */
async function registrationMode() {
    const mode = ['open', 'invite', 'closed'].includes(process.env.REGISTRATION) ? process.env.REGISTRATION : 'invite';
    const [[{ n }]] = await promisePool.query('SELECT COUNT(*) AS n FROM users');
    return { mode: Number(n) === 0 ? 'open' : mode, firstUser: Number(n) === 0 };
}

async function buildProfile(userId) {
    const [rows] = await promisePool.query(
        `SELECT u.id, u.email, u.username, u.couple_code, u.couple_id, u.birthday, u.bio, u.avatar_url,
                u.created_at, u.token_version, c.couple_start_date, c.yearly_goal
         FROM users u LEFT JOIN couples c ON u.couple_id = c.id
         WHERE u.id = ?`,
        [userId]
    );
    if (!rows.length) return null;
    const u = rows[0];
    const p = await findPartner(promisePool, u.id, u.couple_id);
    return {
        id: u.id,
        email: u.email,
        username: u.username,
        coupleCode: u.couple_code,
        coupleId: u.couple_id,
        partnerId: p?.id || null,
        partner: p ? { id: p.id, username: p.username, email: p.email, birthday: p.birthday, bio: p.bio, avatarUrl: p.avatar_url || null } : null,
        birthday: u.birthday,
        bio: u.bio,
        avatarUrl: u.avatar_url || null,
        coupleStartDate: u.couple_start_date,
        yearlyGoal: u.yearly_goal || 150,
        createdAt: u.created_at,
        tokenVersion: u.token_version || 0
    };
}

/** Ouvre / rafraîchit la session (cookie httpOnly uniquement : le jeton n'est jamais exposé au JavaScript) */
async function sendSession(req, res, userId, status = 200, message) {
    const profile = await buildProfile(userId);
    setAuthCookie(req, res, generateToken(profile));
    delete profile.tokenVersion;
    res.status(status).json({ message, user: profile });
}

/**
 * Réunit deux comptes : `joinerId` rejoint le couple de `hostId`.
 * Les souvenirs déjà créés par chacun sont tous conservés dans le couple commun.
 */
async function joinCouples(conn, joinerId, hostId) {
    const [[host]] = await conn.query('SELECT id, couple_id, couple_code FROM users WHERE id = ? FOR UPDATE', [hostId]);
    const [[joiner]] = await conn.query('SELECT id, couple_id FROM users WHERE id = ? FOR UPDATE', [joinerId]);
    if (!host || !joiner) throw Object.assign(new Error('Compte introuvable.'), { status: 404 });

    let target = host.couple_id;
    if (!target) target = await giveOwnCouple(conn, host.id, host.couple_code);

    const [members] = await conn.query('SELECT id FROM users WHERE couple_id IN (?, ?) AND id NOT IN (?, ?)',
        [target, joiner.couple_id || 0, host.id, joiner.id]);
    if (members.length) throw Object.assign(new Error('L\'un de vous est déjà en couple.'), { status: 400 });

    const old = joiner.couple_id;
    if (old && old !== target) {
        for (const t of COUPLE_TABLES) {
            await conn.query(`UPDATE \`${t}\` SET couple_id = ? WHERE couple_id = ?`, [target, old]);
        }
        const [[o]] = await conn.query('SELECT couple_start_date FROM couples WHERE id = ?', [old]);
        if (o?.couple_start_date) {
            await conn.query('UPDATE couples SET couple_start_date = COALESCE(couple_start_date, ?) WHERE id = ?', [o.couple_start_date, target]);
        }
    }
    await conn.query('UPDATE users SET couple_id = ?, partner_id = ? WHERE id = ?', [target, host.id, joiner.id]);
    await conn.query('UPDATE users SET partner_id = ? WHERE id = ?', [joiner.id, host.id]);
    if (old && old !== target) await conn.query('DELETE FROM couples WHERE id = ?', [old]);
    await conn.query('DELETE FROM link_requests WHERE from_user_id IN (?, ?) OR to_user_id IN (?, ?)', [host.id, joiner.id, host.id, joiner.id]);
    await conn.query('UPDATE invitations SET used_at = NOW() WHERE user_id IN (?, ?) AND used_at IS NULL', [host.id, joiner.id]);
}

/** Étape « code reçu par email » : pas encore de session */
async function askCode(res, userId, kind, email, status = 202) {
    const challenge = await twofa.createChallenge(userId, kind, email);
    res.status(status).json({ step: 'code', challenge, email: twofa.maskEmail(email), kind });
}

function notifyLinked(a, b) {
    realtime.emitTo(a, 'partner-linked', {});
    realtime.emitTo(b, 'partner-linked', {});
}

// -------------------------------------------------------------
// Configuration publique
// -------------------------------------------------------------
router.get('/config', async (req, res) => {
    try {
        const { mode, firstUser } = await registrationMode();
        res.json({ registration: mode, firstUser, passwordResetByEmail: mailer.enabled(), twoFactor: twofa.enabled() });
    } catch (e) {
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Vérifier une invitation (page d'inscription)
router.get('/invitations/:token', async (req, res) => {
    const [rows] = await promisePool.query(
        `SELECT i.token, u.username FROM invitations i JOIN users u ON u.id = i.user_id
         WHERE i.token = ? AND i.used_at IS NULL AND i.expires_at > NOW()`,
        [String(req.params.token)]
    );
    if (!rows.length) return res.status(404).json({ error: 'Invitation invalide ou expirée.' });
    res.json({ valid: true, inviterName: rows[0].username });
});

// -------------------------------------------------------------
// Inscription (sur invitation par défaut)
// -------------------------------------------------------------
router.post('/register', registerLimiter, async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const username = String(req.body.username || '').trim();
    const { password, confirmPassword } = req.body;
    const inviteToken = String(req.body.invite || '').trim();

    if (!email || !username || !password || !confirmPassword) return res.status(400).json({ error: 'Tous les champs sont requis.' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Adresse email invalide.' });
    if (username.length > 100) return res.status(400).json({ error: 'Le prénom est trop long.' });
    if (password !== confirmPassword) return res.status(400).json({ error: 'Les mots de passe ne correspondent pas.' });
    if (passwordError(password)) return res.status(400).json({ error: passwordError(password) });

    const connection = await promisePool.getConnection();
    try {
        const { mode } = await registrationMode();
        let invite = null;
        if (inviteToken) {
            const [inv] = await connection.query(
                'SELECT token, user_id FROM invitations WHERE token = ? AND used_at IS NULL AND expires_at > NOW()',
                [inviteToken]
            );
            invite = inv[0] || null;
            if (!invite) return res.status(400).json({ error: 'Cette invitation est invalide ou a expiré.' });
        } else if (mode !== 'open') {
            return res.status(403).json({
                error: mode === 'closed'
                    ? 'Les inscriptions sont fermées.'
                    : 'Les inscriptions se font sur invitation : demandez un lien d\'invitation à votre moitié.'
            });
        }

        await connection.beginTransaction();
        const [existing] = await connection.query('SELECT id FROM users WHERE email = ?', [email]);
        if (existing.length) {
            await connection.rollback();
            return res.status(409).json({ error: 'Cet email est déjà utilisé.' });
        }

        const passwordHash = await bcrypt.hash(String(password), SALT_ROUNDS);
        let code = newCode();
        for (let i = 0; i < 5; i++) {
            const [t] = await connection.query('SELECT id FROM users WHERE couple_code = ? UNION SELECT id FROM couples WHERE couple_code = ?', [code, code]);
            if (!t.length) break;
            code = newCode();
        }
        const [c] = await connection.query('INSERT INTO couples (couple_code) VALUES (?)', [code]);
        const [r] = await connection.query(
            'INSERT INTO users (email, username, password_hash, couple_code, couple_id) VALUES (?, ?, ?, ?, ?)',
            [email, username.substring(0, 100), passwordHash, code, c.insertId]
        );

        // Invitation : la personne qui a invité l'a voulu → liaison immédiate
        if (invite) {
            const [[host]] = await connection.query('SELECT couple_id FROM users WHERE id = ?', [invite.user_id]);
            const [others] = await connection.query('SELECT id FROM users WHERE couple_id = ? AND id <> ?', [host?.couple_id || 0, invite.user_id]);
            if (host && !others.length) {
                await joinCouples(connection, r.insertId, invite.user_id);
            }
            await connection.query('UPDATE invitations SET used_at = NOW() WHERE token = ?', [invite.token]);
        }

        await connection.commit();
        if (invite) notifyLinked(invite.user_id, r.insertId);
        // Adresse à confirmer par un code avant d'ouvrir le compte
        if (twofa.enabled()) {
            try {
                return await askCode(res, r.insertId, 'signup', email);
            } catch (e) {
                console.error('Envoi du code d\'inscription :', e.message);
                return res.status(502).json({ error: 'Compte créé, mais l\'email de confirmation n\'a pas pu partir. Connectez-vous pour recevoir un nouveau code.' });
            }
        }
        await sendSession(req, res, r.insertId, 201, 'Compte créé avec succès !');
    } catch (error) {
        await connection.rollback().catch(() => {});
        console.error('Erreur lors de l\'inscription:', error);
        res.status(error.status || 500).json({ error: error.status ? error.message : 'Erreur serveur lors de l\'inscription.' });
    } finally {
        connection.release();
    }
});

// -------------------------------------------------------------
// Connexion / déconnexion
// -------------------------------------------------------------
router.post('/login', loginIpLimiter, loginLimiter, async (req, res) => {
    try {
        const email = String(req.body.email || '').trim().toLowerCase();
        const { password } = req.body;
        if (!email || !password) return res.status(400).json({ error: 'Email et mot de passe requis.' });

        const [users] = await promisePool.query('SELECT id, email, password_hash, email_verified_at FROM users WHERE email = ?', [email]);
        const pass = String(password).slice(0, PASSWORD_MAX);
        const isValid = await bcrypt.compare(pass, users[0]?.password_hash || DUMMY_HASH) && users.length > 0;
        if (!isValid) return res.status(401).json({ error: 'Email ou mot de passe incorrect.' });

        loginLimiter.reset(req);
        // Double authentification : code par email, sauf sur un appareil déjà vérifié
        if (twofa.enabled() && !(users[0].email_verified_at && await twofa.isTrusted(req, users[0].id))) {
            return await askCode(res, users[0].id, users[0].email_verified_at ? 'login' : 'signup', users[0].email);
        }
        await sendSession(req, res, users[0].id, 200, 'Connexion réussie !');
    } catch (error) {
        console.error('Erreur lors de la connexion:', error);
        res.status(500).json({ error: 'Erreur serveur lors de la connexion.' });
    }
});

router.post('/logout', (req, res) => {
    clearAuthCookie(res);
    res.json({ message: 'Déconnexion réussie.' });
});

// Code reçu par email (inscription ou connexion) → ouverture de la session
router.post('/verify', codeLimiter, async (req, res) => {
    try {
        const result = await twofa.verify(req.body.challenge, req.body.code, ['signup', 'login']);
        if (result.error) return res.status(400).json({ error: result.error, expired: !!result.expired });
        const { user_id: userId } = result.challenge;
        await promisePool.query('UPDATE users SET email_verified_at = COALESCE(email_verified_at, NOW()) WHERE id = ?', [userId]);
        if (req.body.trust !== false) await twofa.trustDevice(req, res, userId);
        await sendSession(req, res, userId, 200, 'Bienvenue !');
    } catch (error) {
        console.error('Erreur vérification du code:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.post('/resend', resendLimiter, async (req, res) => {
    try {
        const r = await twofa.resend(req.body.challenge);
        if (r.error) return res.status(400).json({ error: r.error });
        res.json({ message: 'Nouveau code envoyé.' });
    } catch (error) {
        console.error('Erreur renvoi du code:', error);
        res.status(502).json({ error: 'L\'email n\'a pas pu partir. Réessayez dans un instant.' });
    }
});

// Déconnecter TOUS les appareils (révoque toutes les sessions)
router.post('/logout-all', authenticateToken, async (req, res) => {
    await promisePool.query('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [req.user.id]);
    await promisePool.query('DELETE FROM push_subscriptions WHERE user_id = ?', [req.user.id]);
    await twofa.forgetDevices(req.user.id);
    realtime.emitTo(req.user.id, 'session-revoked', {});
    clearAuthCookie(res);
    res.json({ message: 'Tous vos appareils ont été déconnectés.' });
});

// Profil (rafraîchit aussi la session)
router.get('/me', authenticateToken, async (req, res) => {
    try {
        await sendSession(req, res, req.user.id);
    } catch (error) {
        console.error('Erreur lors de la récupération du profil:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// -------------------------------------------------------------
// Invitations & demandes de liaison
// -------------------------------------------------------------
router.post('/invitations', authenticateToken, async (req, res) => {
    try {
        if (req.user.partnerId) return res.status(400).json({ error: 'Vous êtes déjà en couple.' });
        const [existing] = await promisePool.query(
            'SELECT token, expires_at FROM invitations WHERE user_id = ? AND used_at IS NULL AND expires_at > NOW() + INTERVAL 1 DAY ORDER BY expires_at DESC LIMIT 1',
            [req.user.id]
        );
        let token = existing[0]?.token;
        if (!token) {
            token = crypto.randomBytes(16).toString('hex');
            await promisePool.query('INSERT INTO invitations (token, user_id, expires_at) VALUES (?, ?, NOW() + INTERVAL 7 DAY)', [token, req.user.id]);
        }
        const base = publicBase(req) || '';
        res.json({ token, url: `${base}/register.html?invite=${token}`, validDays: 7 });
    } catch (error) {
        console.error('Erreur invitation:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

router.get('/link-requests', authenticateToken, async (req, res) => {
    const [incoming] = await promisePool.query(
        `SELECT r.id, r.created_at, u.username, u.avatar_url AS avatarUrl FROM link_requests r JOIN users u ON u.id = r.from_user_id
         WHERE r.to_user_id = ? ORDER BY r.created_at DESC`, [req.user.id]);
    const [outgoing] = await promisePool.query(
        `SELECT r.id, r.created_at, u.username FROM link_requests r JOIN users u ON u.id = r.to_user_id
         WHERE r.from_user_id = ? ORDER BY r.created_at DESC`, [req.user.id]);
    res.json({ incoming, outgoing });
});

async function createLinkRequest(req, res) {
    try {
        const code = String(req.body.coupleCode || '').trim().toUpperCase();
        if (!code) return res.status(400).json({ error: 'Code de couple requis.' });
        if (req.user.partnerId) return res.status(400).json({ error: 'Vous êtes déjà en couple.' });

        const [targets] = await promisePool.query('SELECT id, username FROM users WHERE couple_code = ? AND id <> ?', [code, req.user.id]);
        if (!targets.length) return res.status(404).json({ error: 'Aucun compte trouvé avec ce code.' });
        const target = targets[0];
        const targetUser = await loadUser(target.id);
        if (targetUser.partnerId) return res.status(400).json({ error: 'Cette personne est déjà en couple.' });

        // Si l'autre m'avait déjà envoyé une demande → acceptation mutuelle immédiate
        const [mutual] = await promisePool.query('SELECT id FROM link_requests WHERE from_user_id = ? AND to_user_id = ?', [target.id, req.user.id]);
        if (mutual.length) {
            const conn = await promisePool.getConnection();
            try {
                await conn.beginTransaction();
                await joinCouples(conn, target.id, req.user.id);
                await conn.commit();
            } catch (e) {
                await conn.rollback().catch(() => {});
                throw e;
            } finally {
                conn.release();
            }
            notifyLinked(target.id, req.user.id);
            return sendSession(req, res, req.user.id, 200, 'Vous êtes maintenant liés !');
        }

        await promisePool.query('INSERT IGNORE INTO link_requests (from_user_id, to_user_id) VALUES (?, ?)', [req.user.id, target.id]);
        realtime.emitTo(target.id, 'link-request', { from: req.user.username });
        push.notifyUser(target.id, {
            title: 'Demande de liaison',
            body: `${req.user.username} souhaite relier son compte au vôtre`,
            url: '/app#nous',
            tag: 'link'
        }).catch(() => {});
        res.status(202).json({ pending: true, message: `Demande envoyée à ${target.username}. Elle devra l'accepter.` });
    } catch (error) {
        console.error('Erreur demande de liaison:', error);
        res.status(error.status || 500).json({ error: error.status ? error.message : 'Erreur serveur.' });
    }
}

router.post('/link-requests', authenticateToken, linkLimiter, createLinkRequest);
// Compatibilité avec l'ancienne route : crée désormais une demande à confirmer
router.post('/link-partner', authenticateToken, linkLimiter, createLinkRequest);

router.post('/link-requests/:id/accept', authenticateToken, async (req, res) => {
    const conn = await promisePool.getConnection();
    try {
        const [rows] = await conn.query('SELECT * FROM link_requests WHERE id = ? AND to_user_id = ?', [req.params.id, req.user.id]);
        if (!rows.length) return res.status(404).json({ error: 'Demande introuvable.' });
        await conn.beginTransaction();
        // Celui qui a fait la demande rejoint le couple de celui qui accepte
        await joinCouples(conn, rows[0].from_user_id, req.user.id);
        await conn.commit();
        notifyLinked(rows[0].from_user_id, req.user.id);
        push.notifyUser(rows[0].from_user_id, { title: 'C\'est fait !', body: `${req.user.username} a accepté : vos comptes sont liés`, url: '/app', tag: 'link' }).catch(() => {});
        await sendSession(req, res, req.user.id, 200, 'Vous êtes maintenant liés !');
    } catch (error) {
        await conn.rollback().catch(() => {});
        console.error('Erreur acceptation liaison:', error);
        res.status(error.status || 500).json({ error: error.status ? error.message : 'Erreur serveur.' });
    } finally {
        conn.release();
    }
});

router.delete('/link-requests/:id', authenticateToken, async (req, res) => {
    const [r] = await promisePool.query('DELETE FROM link_requests WHERE id = ? AND (to_user_id = ? OR from_user_id = ?)', [req.params.id, req.user.id, req.user.id]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Demande introuvable.' });
    res.status(204).send();
});

// Délier : chacun garde une copie complète des souvenirs communs (sauf si l'on choisit de partir sans)
router.post('/unlink-partner', authenticateToken, async (req, res) => {
    const conn = await promisePool.getConnection();
    try {
        const partnerId = req.user.partnerId;
        if (!partnerId) return res.status(400).json({ error: 'Aucun partenaire lié.' });
        const keepCopy = req.body.keepCopy !== false;

        await conn.beginTransaction();
        const [[me]] = await conn.query('SELECT couple_code FROM users WHERE id = ?', [req.user.id]);
        const oldCouple = req.user.coupleId;
        const newCouple = await giveOwnCouple(conn, req.user.id, me.couple_code);
        if (keepCopy) await copyCoupleData(conn, oldCouple, newCouple);
        await conn.query('UPDATE users SET partner_id = NULL WHERE id = ?', [partnerId]);
        await conn.commit();

        realtime.emitTo(partnerId, 'partner-unlinked', {});
        await sendSession(req, res, req.user.id, 200, 'Comptes déliés.');
    } catch (error) {
        await conn.rollback().catch(() => {});
        console.error('Erreur lors du déliage du partenaire:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    } finally {
        conn.release();
    }
});

// -------------------------------------------------------------
// Profil
// -------------------------------------------------------------
router.put('/profile', authenticateToken, async (req, res) => {
    const username = String(req.body.username || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const { birthday, bio } = req.body;

    if (!username || !email) return res.status(400).json({ error: 'Prénom et email requis.' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Adresse email invalide.' });

    const connection = await promisePool.getConnection();
    try {
        // Changer d'email exige le mot de passe (protection en cas d'appareil laissé ouvert)
        if (email !== req.user.email) {
            const [[u]] = await connection.query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
            const ok = req.body.currentPassword && await bcrypt.compare(String(req.body.currentPassword), u.password_hash);
            if (!ok) return res.status(400).json({ error: 'Pour changer d\'email, saisissez votre mot de passe actuel.', needPassword: true });
        }

        await connection.beginTransaction();
        const [existing] = await connection.query('SELECT id FROM users WHERE email = ? AND id != ?', [email, req.user.id]);
        if (existing.length) {
            await connection.rollback();
            return res.status(409).json({ error: 'Cet email est déjà utilisé.' });
        }

        // Nouvelle adresse : appliquée seulement une fois confirmée par le code qu'elle reçoit
        const emailPending = twofa.enabled() && email !== req.user.email;
        await connection.query(
            'UPDATE users SET username = ?, email = ?, birthday = ?, bio = ? WHERE id = ?',
            [username.substring(0, 100), emailPending ? req.user.email : email, cleanDate(birthday), bio ? String(bio).substring(0, 2000) : null, req.user.id]
        );
        if (req.user.coupleId) {
            if (Object.prototype.hasOwnProperty.call(req.body, 'coupleStartDate')) {
                await connection.query('UPDATE couples SET couple_start_date = ? WHERE id = ?', [cleanDate(req.body.coupleStartDate), req.user.coupleId]);
            }
            if (req.body.yearlyGoal !== undefined) {
                const goal = Math.max(1, Math.min(9999, parseInt(req.body.yearlyGoal, 10) || 150));
                await connection.query('UPDATE couples SET yearly_goal = ? WHERE id = ?', [goal, req.user.coupleId]);
            }
        }
        await connection.commit();
        realtime.changed(req.user, 'profile');
        if (emailPending) {
            const challenge = await twofa.createChallenge(req.user.id, 'email', email, email);
            return res.status(202).json({ step: 'email-code', challenge, email: twofa.maskEmail(email), message: 'Profil enregistré. Confirmez votre nouvelle adresse avec le code reçu.' });
        }
        await sendSession(req, res, req.user.id, 200, 'Profil mis à jour avec succès.');
    } catch (error) {
        await connection.rollback().catch(() => {});
        console.error('Erreur lors de la mise à jour du profil:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    } finally {
        connection.release();
    }
});

// Confirmer la nouvelle adresse email avec le code qu'elle a reçu
router.post('/verify-email', authenticateToken, codeLimiter, async (req, res) => {
    try {
        const result = await twofa.verify(req.body.challenge, req.body.code, ['email']);
        if (result.error) return res.status(400).json({ error: result.error, expired: !!result.expired });
        const { user_id: userId, payload: email } = result.challenge;
        if (userId !== req.user.id) return res.status(400).json({ error: 'Ce code ne correspond pas à votre compte.' });
        const [taken] = await promisePool.query('SELECT id FROM users WHERE email = ? AND id <> ?', [email, userId]);
        if (taken.length) return res.status(409).json({ error: 'Cet email est déjà utilisé.' });
        await promisePool.query('UPDATE users SET email = ?, email_verified_at = NOW() WHERE id = ?', [email, userId]);
        await sendSession(req, res, userId, 200, 'Adresse email confirmée.');
    } catch (error) {
        console.error('Erreur confirmation email:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Photo de profil
function removeAvatarFile(url) {
    if (url && url.startsWith('/uploads/avatars/')) fs.unlink(path.join(AVATAR_DIR, path.basename(url)), () => {});
}

router.post('/avatar', authenticateToken, avatarUpload.single('avatar'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'Choisissez une image (JPG, PNG, WebP).' });
        fs.mkdirSync(AVATAR_DIR, { recursive: true });
        const base = `${req.user.id}-${crypto.randomBytes(8).toString('hex')}`;
        let filename;
        if (sharp) {
            filename = `${base}.webp`;
            // Le réencodage supprime toutes les métadonnées (dont la position GPS)
            await sharp(req.file.buffer, { failOn: 'none' }).rotate()
                .resize(320, 320, { fit: 'cover', position: 'attention' })
                .webp({ quality: 82 })
                .toFile(path.join(AVATAR_DIR, filename));
        } else {
            const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }[req.file.mimetype];
            let b = req.file.buffer;
            const valid = (b[0] === 0xFF && b[1] === 0xD8) || b.slice(1, 4).toString() === 'PNG' ||
                b.slice(0, 4).toString() === 'GIF8' || b.slice(8, 12).toString() === 'WEBP';
            if (!valid) return res.status(400).json({ error: 'Fichier non reconnu comme image.' });
            if (ext === '.jpg') b = stripJpegLocation(b).buffer;
            filename = base + ext;
            fs.writeFileSync(path.join(AVATAR_DIR, filename), b);
        }
        const [old] = await promisePool.query('SELECT avatar_url FROM users WHERE id = ?', [req.user.id]);
        await promisePool.query('UPDATE users SET avatar_url = ? WHERE id = ?', [`/uploads/avatars/${filename}`, req.user.id]);
        removeAvatarFile(old[0]?.avatar_url);
        realtime.changed(req.user, 'profile');
        await sendSession(req, res, req.user.id, 200, 'Photo de profil mise à jour.');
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
        await sendSession(req, res, req.user.id, 200, 'Photo de profil retirée.');
    } catch (error) {
        console.error('Erreur avatar:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// -------------------------------------------------------------
// Mots de passe
// -------------------------------------------------------------

// Changer : les autres appareils sont déconnectés, celui-ci reste connecté
router.post('/change-password', authenticateToken, async (req, res) => {
    try {
        const { currentPassword, newPassword } = req.body;
        if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Les deux mots de passe sont requis.' });
        if (passwordError(newPassword)) return res.status(400).json({ error: passwordError(newPassword) });

        const [[u]] = await promisePool.query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
        if (!(await bcrypt.compare(String(currentPassword).slice(0, PASSWORD_MAX), u.password_hash))) {
            return res.status(400).json({ error: 'Mot de passe actuel incorrect.' });
        }
        const newHash = await bcrypt.hash(String(newPassword), SALT_ROUNDS);
        await promisePool.query('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', [newHash, req.user.id]);
        await twofa.forgetDevices(req.user.id);
        await sendSession(req, res, req.user.id, 200, 'Mot de passe changé. Vos autres appareils ont été déconnectés.');
        // Les autres appareils sont prévenus ; pas celui-ci (il a déjà sa nouvelle session)
        const io = req.app.get('io');
        if (io) (req.user.socketId ? io.to(realtime.room(req.user.id)).except(req.user.socketId) : io.to(realtime.room(req.user.id))).emit('session-revoked', {});
    } catch (error) {
        console.error('Erreur lors du changement de mot de passe:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// Mot de passe oublié (si l'envoi d'e-mails est configuré)
router.post('/forgot', forgotLimiter, async (req, res) => {
    const generic = { message: 'Si un compte existe avec cet email, un lien de réinitialisation vient d\'être envoyé.' };
    try {
        if (!mailer.enabled()) {
            return res.status(501).json({ error: 'L\'envoi d\'e-mails n\'est pas configuré sur ce serveur. Demandez à l\'administrateur de réinitialiser votre mot de passe.' });
        }
        const base = publicBase(req);
        if (!base) {
            console.error('Mot de passe oublié : PUBLIC_URL doit être défini en production (adresse du site dans les liens).');
            return res.status(503).json({ error: 'Service momentanément indisponible. Réessayez plus tard.' });
        }
        const email = String(req.body.email || '').trim().toLowerCase().slice(0, 254);
        const [users] = await promisePool.query('SELECT id, username FROM users WHERE email = ?', [email]);
        if (!users.length) return res.json(generic);

        const token = crypto.randomBytes(32).toString('hex');
        await promisePool.query('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (?, ?, NOW() + INTERVAL 1 HOUR)', [sha256(token), users[0].id]);
        const link = `${base}/reset.html?token=${token}`;
        await mailer.send({
            to: email,
            subject: 'Cosy Diary — réinitialisation du mot de passe',
            text: `Bonjour ${users[0].username},\n\nPour choisir un nouveau mot de passe, ouvrez ce lien (valable 1 heure) :\n${link}\n\nSi vous n'êtes pas à l'origine de cette demande, ignorez ce message.\n\nCosy Diary`,
            html: `<p>Bonjour ${users[0].username.replace(/[<>&"']/g, '')},</p><p>Pour choisir un nouveau mot de passe, cliquez ici (lien valable 1 heure) :</p><p><a href="${link}">Réinitialiser mon mot de passe</a></p><p>Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.</p><p>Cosy Diary</p>`
        });
        res.json(generic);
    } catch (error) {
        console.error('Erreur mot de passe oublié:', error);
        res.status(500).json({ error: 'Impossible d\'envoyer l\'e-mail pour le moment.' });
    }
});

router.post('/reset', forgotLimiter, async (req, res) => {
    try {
        const token = String(req.body.token || '');
        const password = String(req.body.password || '');
        if (passwordError(password)) return res.status(400).json({ error: passwordError(password) });
        const [rows] = await promisePool.query(
            'SELECT user_id FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > NOW()',
            [sha256(token)]
        );
        if (!rows.length) return res.status(400).json({ error: 'Lien invalide ou expiré. Refaites une demande.' });
        const hash = await bcrypt.hash(password, SALT_ROUNDS);
        await promisePool.query('UPDATE users SET password_hash = ?, token_version = token_version + 1, email_verified_at = COALESCE(email_verified_at, NOW()) WHERE id = ?', [hash, rows[0].user_id]);
        await twofa.forgetDevices(rows[0].user_id);
        await promisePool.query('UPDATE password_resets SET used_at = NOW() WHERE user_id = ? AND used_at IS NULL', [rows[0].user_id]);
        await sendSession(req, res, rows[0].user_id, 200, 'Mot de passe modifié.');
    } catch (error) {
        console.error('Erreur réinitialisation:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
});

// -------------------------------------------------------------
// Suppression du compte (RGPD)
//  - en couple : le compte est anonymisé et délié ; votre moitié garde le journal
//    commun (souvenirs, photos, conversation), comme dans une messagerie ;
//  - seul : tout est effacé définitivement, fichiers compris.
// -------------------------------------------------------------
const VOICE_DIR = path.join(UPLOAD_DIR, 'voice');

router.post('/delete-account', authenticateToken, deleteLimiter, async (req, res) => {
    const conn = await promisePool.getConnection();
    const files = { photos: [], voice: [], avatar: null };
    try {
        const [[u]] = await conn.query('SELECT password_hash, avatar_url FROM users WHERE id = ?', [req.user.id]);
        const ok = u && await bcrypt.compare(String(req.body.password || '').slice(0, PASSWORD_MAX), u.password_hash);
        if (!ok) return res.status(400).json({ error: 'Mot de passe incorrect.' });
        files.avatar = u.avatar_url;
        const { partnerId, coupleId } = req.user;

        await conn.beginTransaction();
        await conn.query('DELETE FROM push_subscriptions WHERE user_id = ?', [req.user.id]);
        await conn.query('DELETE FROM link_requests WHERE from_user_id = ? OR to_user_id = ?', [req.user.id, req.user.id]);
        await conn.query('DELETE FROM invitations WHERE user_id = ?', [req.user.id]);
        await conn.query('DELETE FROM password_resets WHERE user_id = ?', [req.user.id]);
        await conn.query('DELETE FROM trusted_devices WHERE user_id = ?', [req.user.id]);
        await conn.query('DELETE FROM auth_challenges WHERE user_id = ?', [req.user.id]);

        if (partnerId) {
            const scrambled = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 4);
            await conn.query(
                `UPDATE users SET email = ?, username = 'Ancien compte', password_hash = ?, couple_id = NULL, partner_id = NULL,
                        couple_code = ?, birthday = NULL, bio = NULL, avatar_url = NULL, token_version = token_version + 1,
                        notify_memories = 0, notify_question = 0
                 WHERE id = ?`,
                [`supprime-${req.user.id}-${crypto.randomBytes(4).toString('hex')}@compte-supprime.invalid`, scrambled,
                    `X${crypto.randomBytes(6).toString('hex').toUpperCase()}`, req.user.id]
            );
            await conn.query('UPDATE users SET partner_id = NULL WHERE id = ?', [partnerId]);
            await conn.query('DELETE FROM moods WHERE user_id = ?', [req.user.id]);
        } else {
            if (coupleId) {
                const [photos] = await conn.query('SELECT filename, thumb_filename FROM photos WHERE couple_id = ?', [coupleId]);
                const [voice] = await conn.query('SELECT attachment FROM messages WHERE couple_id = ? AND attachment IS NOT NULL', [coupleId]);
                files.photos = photos;
                files.voice = voice.map(v => v.attachment);
                await conn.query("DELETE FROM reactions WHERE couple_id = ?", [coupleId]);
                for (const t of ['chat_arrows', 'moods', 'question_answers', 'messages', 'photos', 'wishes', 'films', 'special_dates', 'activities']) {
                    await conn.query(`DELETE FROM \`${t}\` WHERE couple_id = ?`, [coupleId]);
                }
            }
            await conn.query('DELETE FROM users WHERE id = ?', [req.user.id]);
            if (coupleId) await conn.query('DELETE FROM couples WHERE id = ?', [coupleId]);
        }
        await conn.commit();

        // Fichiers : après coup (une copie de couple peut partager un fichier)
        for (const p of files.photos) await images.removePhotoFiles(p.filename, p.thumb_filename).catch(() => {});
        for (const a of files.voice) {
            const [[used]] = await promisePool.query('SELECT COUNT(*) AS n FROM messages WHERE attachment = ?', [a]);
            if (!Number(used.n)) fs.unlink(path.join(VOICE_DIR, path.basename(a)), () => {});
        }
        removeAvatarFile(files.avatar);

        realtime.emitTo(req.user.id, 'session-revoked', {});
        if (partnerId) realtime.emitTo(partnerId, 'partner-unlinked', {});
        clearAuthCookie(res);
        res.clearCookie(twofa.TRUST_COOKIE, { path: '/api/auth' });
        res.json({ message: 'Votre compte a été supprimé.' });
    } catch (error) {
        await conn.rollback().catch(() => {});
        console.error('Erreur suppression de compte:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    } finally {
        conn.release();
    }
});

module.exports = router;
module.exports.buildProfile = buildProfile;
