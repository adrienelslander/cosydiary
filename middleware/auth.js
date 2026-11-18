const jwt = require('jsonwebtoken');
const { promisePool } = require('../config/db');

const JWT_SECRET = process.env.JWT_SECRET || 'votre_secret_jwt_tres_securise';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '30d';
const COOKIE_MAX_AGE = 30 * 24 * 60 * 60 * 1000;

function extractToken(req) {
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
        const value = header.slice(7).trim();
        if (value && value !== 'null' && value !== 'undefined') return value;
    }
    return req.cookies?.token || null;
}

/**
 * Charge l'utilisateur à jour depuis la base.
 * On ne se fie PAS au partnerId / coupleId contenus dans le token : ils peuvent
 * être périmés (ex. le partenaire s'est lié après la connexion), ce qui causait
 * des photos / messages non synchronisés.
 */
async function loadUser(id) {
    const [rows] = await promisePool.query(
        'SELECT id, email, username, partner_id, couple_id FROM users WHERE id = ?',
        [id]
    );
    if (rows.length === 0) return null;
    const u = rows[0];
    return {
        id: u.id,
        email: u.email,
        username: u.username,
        partnerId: u.partner_id || null,
        coupleId: u.couple_id || null
    };
}

async function authenticateToken(req, res, next) {
    const token = extractToken(req);
    if (!token) {
        return res.status(401).json({ error: 'Accès non autorisé. Veuillez vous connecter.' });
    }

    let decoded;
    try {
        decoded = jwt.verify(token, JWT_SECRET);
    } catch (err) {
        return res.status(401).json({ error: 'Session expirée. Veuillez vous reconnecter.' });
    }

    try {
        const user = await loadUser(decoded.id);
        if (!user) {
            return res.status(401).json({ error: 'Compte introuvable.' });
        }
        req.user = user;
        next();
    } catch (error) {
        console.error('Erreur middleware auth:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
}

function generateToken(user) {
    return jwt.sign(
        {
            id: user.id,
            email: user.email,
            username: user.username,
            partnerId: user.partner_id ?? user.partnerId ?? null,
            coupleId: user.couple_id ?? user.coupleId ?? null
        },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRES_IN }
    );
}

function setAuthCookie(res, token) {
    res.cookie('token', token, {
        httpOnly: true,
        secure: process.env.COOKIE_SECURE === 'true',
        sameSite: 'lax',
        maxAge: COOKIE_MAX_AGE
    });
}

module.exports = {
    JWT_SECRET,
    authenticateToken,
    generateToken,
    setAuthCookie,
    extractToken,
    loadUser
};
