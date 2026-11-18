/**
 * Limitation de débit simple, en mémoire (suffisant pour un seul serveur).
 * rateLimit({ windowMs, max, key, message })
 */
function rateLimit({ windowMs, max, key = (req) => req.user?.id || req.ip, message = 'Trop de requêtes, réessayez dans un instant.' }) {
    const hits = new Map();
    setInterval(() => {
        const now = Date.now();
        for (const [k, v] of hits) if (now - v.start > windowMs) hits.delete(k);
    }, windowMs).unref();

    const limiter = (req, res, next) => {
        const k = String(key(req));
        const now = Date.now();
        let entry = hits.get(k);
        if (!entry || now - entry.start > windowMs) {
            entry = { start: now, count: 0 };
            hits.set(k, entry);
        }
        entry.count++;
        if (entry.count > max) {
            res.setHeader('Retry-After', Math.ceil((entry.start + windowMs - now) / 1000));
            return res.status(429).json({ error: message });
        }
        next();
    };
    limiter.reset = (req) => hits.delete(String(key(req)));
    /** Vérification manuelle (sans réponse HTTP), ex. Socket.IO */
    limiter.check = (k) => {
        const now = Date.now();
        let entry = hits.get(String(k));
        if (!entry || now - entry.start > windowMs) {
            entry = { start: now, count: 0 };
            hits.set(String(k), entry);
        }
        entry.count++;
        return entry.count <= max;
    };
    return limiter;
}

module.exports = { rateLimit };
