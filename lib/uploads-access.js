/**
 * Accès aux fichiers photo : uniquement pour une personne connectée, et seulement aux
 * photos de SON couple (y compris dans la corbeille) et aux photos de profil
 * de son couple (ou d'une personne qui lui a envoyé une demande de liaison).
 */
const path = require('path');
const express = require('express');
const { promisePool } = require('../config/db');
const { extractToken, userFromToken } = require('../middleware/auth');
const { UPLOAD_DIR } = require('./images');

const cache = new Map(); // `${coupleId}|${chemin}` → autorisé (bool), mémoire bornée
const remember = (key, ok) => {
    if (cache.size > 5000) cache.delete(cache.keys().next().value);
    cache.set(key, ok);
    return ok;
};

async function canAccess(user, rel) {
    const key = `${user.id}|${user.coupleId}|${rel}`;
    if (cache.has(key)) return cache.get(key);
    const parts = rel.split('/').filter(Boolean);
    if (parts.length === 1) {
        const [rows] = await promisePool.query('SELECT 1 FROM photos WHERE filename = ? AND couple_id = ? LIMIT 1', [parts[0], user.coupleId]);
        return remember(key, rows.length > 0);
    }
    if (parts.length === 2 && parts[0] === 'thumbs') {
        const [rows] = await promisePool.query('SELECT 1 FROM photos WHERE thumb_filename = ? AND couple_id = ? LIMIT 1', [`thumbs/${parts[1]}`, user.coupleId]);
        return remember(key, rows.length > 0);
    }
    if (parts.length === 2 && parts[0] === 'posters') {
        const [rows] = await promisePool.query('SELECT 1 FROM films WHERE poster = ? AND couple_id = ? LIMIT 1', [`posters/${parts[1]}`, user.coupleId]);
        return remember(key, rows.length > 0);
    }
    if (parts.length === 2 && parts[0] === 'voice') {
        const [rows] = await promisePool.query('SELECT 1 FROM messages WHERE attachment = ? AND couple_id = ? LIMIT 1', [`voice/${parts[1]}`, user.coupleId]);
        return remember(key, rows.length > 0);
    }
    if (parts.length === 2 && parts[0] === 'avatars') {
        const [rows] = await promisePool.query(
            `SELECT 1 FROM users u WHERE u.avatar_url = ? AND (u.id = ? OR u.couple_id = ? OR EXISTS (
                SELECT 1 FROM link_requests r WHERE (r.from_user_id = u.id AND r.to_user_id = ?) OR (r.to_user_id = u.id AND r.from_user_id = ?)
             )) LIMIT 1`,
            [`/uploads/avatars/${parts[1]}`, user.id, user.coupleId, user.id, user.id]
        );
        // Pas de cache pour les avatars (les demandes de liaison changent)
        return rows.length > 0;
    }
    return false;
}

const serve = express.static(UPLOAD_DIR, {
    fallthrough: false,
    index: false,
    dotfiles: 'deny',
    setHeaders: (res) => res.setHeader('Cache-Control', 'private, max-age=31536000, immutable')
});

async function protectedUploads(req, res, next) {
    try {
        const rel = decodeURIComponent(req.path).replace(/\\/g, '/');
        if (rel.includes('..') || rel.includes('\0')) return res.status(400).end();
        const user = await userFromToken(extractToken(req).token);
        if (!user) return res.status(401).end();
        if (!(await canAccess(user, rel))) return res.status(404).end();
        res.setHeader('X-Content-Type-Options', 'nosniff');
        serve(req, res, next);
    } catch (e) {
        next(e);
    }
}

module.exports = { protectedUploads, uploadDir: path.resolve(UPLOAD_DIR) };
