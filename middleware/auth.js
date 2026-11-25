const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { promisePool } = require('../config/db');

const LEGACY_DEFAULT_SECRET = 'votre_secret_jwt_tres_securise';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '30d';
const COOKIE_MAX_AGE = 30 * 24 * 60 * 60 * 1000;

// Le secret n'est JAMAIS la valeur par défaut publique : s'il n'est pas défini dans .env,
// un secret aléatoire est généré une fois puis conservé en base (app_settings).
let secret = (process.env.JWT_SECRET && process.env.JWT_SECRET !== LEGACY_DEFAULT_SECRET) ? process.env.JWT_SECRET : null;

async function initSecret() {
    if (secret) return 'env';
    const [rows] = await promisePool.query("SELECT value FROM app_settings WHERE name = 'jwt_secret'");
    if (rows[0]?.value) {
        secret = rows[0].value;
        return 'db';
    }
    secret = crypto.randomBytes(48).toString('base64url');
    await promisePool.query("INSERT INTO app_settings (name, value) VALUES ('jwt_secret', ?)", [secret]);
    console.warn('🔐 Nouveau secret de session généré (JWT_SECRET absent ou non sûr) : reconnexion nécessaire une fois.');
    return 'generated';
}

const getSecret = () => {
    if (!secret) throw new Error('Secret de session non initialisé');
    return secret;
};

function extractToken(req) {
    const header = req.headers.authorization;
    if (header && header.startsWith('Bearer ')) {
        const value = header.slice(7).trim();
        if (value && value !== 'null' && value !== 'undefined') return { token: value, via: 'header' };
    }
    if (req.cookies?.token) return { token: req.cookies.token, via: 'cookie' };
    return { token: null, via: null };
}

/**
 * Utilisateur à jour depuis la base. Le partenaire est l'autre membre du même couple
 * (source de vérité unique : couple_id), jamais une valeur stockée dans le token.
 */
async function loadUser(id) {
    const [rows] = await promisePool.query(
        `SELECT u.id, u.email, u.username, u.couple_id, u.token_version,
                (SELECT p.id FROM users p WHERE p.couple_id = u.couple_id AND p.id <> u.id ORDER BY p.id LIMIT 1) AS partner_id
         FROM users u WHERE u.id = ?`,
        [id]
    );
    if (!rows.length) return null;
    const u = rows[0];
    return {
        id: u.id,
        email: u.email,
        username: u.username,
        partnerId: u.partner_id || null,
        coupleId: u.couple_id || null,
        tokenVersion: u.token_version || 0
    };
}

/** Vérifie un token et renvoie l'utilisateur, ou null (expiré, révoqué, compte supprimé) */
async function userFromToken(token) {
    if (!token) return null;
    let decoded;
    try {
        decoded = jwt.verify(token, getSecret(), { algorithms: ['HS256'] });
    } catch (e) {
        return null;
    }
    const user = await loadUser(decoded.id);
    if (!user) return null;
    if ((decoded.tv || 0) !== user.tokenVersion) return null; // session révoquée
    return user;
}

async function authenticateToken(req, res, next) {
    const { token } = extractToken(req);
    if (!token) return res.status(401).json({ error: 'Accès non autorisé. Veuillez vous connecter.' });
    try {
        const user = await userFromToken(token);
        if (!user) return res.status(401).json({ error: 'Session expirée. Veuillez vous reconnecter.' });
        // Connexion temps réel de l'appareil à l'origine de la requête (pour ne pas lui renvoyer ses propres changements)
        const sid = req.headers['x-socket-id'];
        if (typeof sid === 'string' && /^[\w-]{1,40}$/.test(sid)) user.socketId = sid;
        req.user = user;
        next();
    } catch (error) {
        console.error('Erreur middleware auth:', error);
        res.status(500).json({ error: 'Erreur serveur.' });
    }
}

function generateToken(user) {
    return jwt.sign(
        { id: user.id, tv: user.tokenVersion ?? user.token_version ?? 0 },
        getSecret(),
        { expiresIn: JWT_EXPIRES_IN, algorithm: 'HS256' }
    );
}

function setAuthCookie(req, res, token) {
    res.cookie('token', token, {
        httpOnly: true,
        // En production, le cookie ne circule qu'en HTTPS (COOKIE_SECURE=false pour un test local en HTTP)
        secure: process.env.COOKIE_SECURE === 'false' ? false : (req.secure || process.env.NODE_ENV === 'production' || process.env.COOKIE_SECURE === 'true'),
        sameSite: 'lax',
        path: '/',
        maxAge: COOKIE_MAX_AGE
    });
}

function clearAuthCookie(res) {
    res.clearCookie('token', { path: '/' });
}

/**
 * Anti-CSRF : toute requête qui modifie des données doit venir du site lui-même
 * (en-tête Origin ou Referer identique à l'hôte), en plus des cookies SameSite.
 */
function allowedOrigins(req) {
    const list = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    if (process.env.PUBLIC_URL) list.push(process.env.PUBLIC_URL.replace(/\/$/, ''));
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    if (host) list.push(`http://${host}`, `https://${host}`);
    return list;
}

/**
 * Adresse publique du site pour les liens envoyés par e-mail (mot de passe, invitation).
 * Jamais déduite de l'en-tête Host en production : un attaquant pourrait sinon faire
 * envoyer à sa victime un lien vers son propre site (et voler le jeton).
 */
function publicBase(req) {
    if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '');
    if (process.env.NODE_ENV === 'production') return null;
    return `${req.protocol}://${req.get('host')}`;
}

function sameOrigin(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    // Appels par script avec jeton explicite (pas de cookie) : pas de risque CSRF
    if (req.headers.authorization && !req.cookies?.token) return next();
    let origin = req.headers.origin || null;
    if (!origin && req.headers.referer) {
        try { origin = new URL(req.headers.referer).origin; } catch (e) { origin = 'invalid'; }
    }
    if (!origin) return next(); // anciens navigateurs / outils : le cookie SameSite protège déjà
    if (allowedOrigins(req).includes(origin)) return next();
    return res.status(403).json({ error: 'Requête refusée (origine inconnue).' });
}

module.exports = {
    initSecret,
    getSecret,
    authenticateToken,
    userFromToken,
    generateToken,
    setAuthCookie,
    clearAuthCookie,
    extractToken,
    loadUser,
    sameOrigin,
    allowedOrigins,
    publicBase
};
