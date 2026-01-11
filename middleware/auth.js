const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'votre_secret_jwt_tres_securise';

// Middleware d'authentification
const authenticateToken = (req, res, next) => {
    // Récupérer le token depuis le cookie ou le header Authorization
    const token = req.cookies?.token || req.headers.authorization?.split(' ')[1];

    if (!token) {
        return res.status(401).json({ error: 'Accès non autorisé. Veuillez vous connecter.' });
    }

    jwt.verify(token, JWT_SECRET, (err, decoded) => {
        if (err) {
            return res.status(403).json({ error: 'Token invalide ou expiré.' });
        }
        req.user = decoded;
        next();
    });
};

// Middleware optionnel (pour les routes qui peuvent être accessibles avec ou sans auth)
const optionalAuth = (req, res, next) => {
    const token = req.cookies?.token || req.headers.authorization?.split(' ')[1];

    if (token) {
        jwt.verify(token, JWT_SECRET, (err, decoded) => {
            if (!err) {
                req.user = decoded;
            }
        });
    }
    next();
};

// Générer un token JWT
const generateToken = (user) => {
    return jwt.sign(
        { 
            id: user.id, 
            email: user.email, 
            username: user.username,
            partnerId: user.partner_id,
            coupleId: user.couple_id
        },
        JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );
};

module.exports = { authenticateToken, optionalAuth, generateToken };

