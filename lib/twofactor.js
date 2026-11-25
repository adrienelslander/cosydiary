/**
 * Vérification de l'email et double authentification (2FA) par code envoyé par email.
 *
 *  - inscription : un code à 6 chiffres confirme l'adresse avant d'ouvrir le compte ;
 *  - connexion : sur un appareil inconnu, le mot de passe ne suffit pas, il faut aussi
 *    le code reçu par email ; l'appareil peut ensuite être retenu 30 jours ;
 *  - changement d'email : la nouvelle adresse est confirmée par un code.
 *
 * Codes : 6 chiffres aléatoires, valables 10 minutes, 5 essais au plus, 4 envois au plus ;
 * seule leur empreinte est gardée en base. Appareils de confiance : cookie httpOnly
 * aléatoire (empreinte en base), révoqué au changement de mot de passe ou à « Tout déconnecter ».
 *
 * TWO_FACTOR=email (forcé) | off (désactivé) ; par défaut, actif dès que l'envoi d'e-mails est configuré.
 */
const crypto = require('crypto');
const { promisePool } = require('../config/db');
const mailer = require('./mailer');

const CODE_TTL_MIN = 10;
const MAX_ATTEMPTS = 5;
const MAX_SENDS = 4;
const TRUST_DAYS = 30;
const TRUST_COOKIE = 'cosy_device';

function enabled() {
    if (process.env.TWO_FACTOR === 'off') return false;
    return mailer.enabled();
}

const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const codeHash = (id, code) => sha256(`${id}:${code}`);
const newCode = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');

/** a•••@gmail.com */
function maskEmail(email) {
    const [name, domain] = String(email).split('@');
    if (!domain) return email;
    return `${name.slice(0, 1)}${'•'.repeat(Math.max(2, Math.min(6, name.length - 1)))}@${domain}`;
}

const SUBJECT = {
    signup: 'Cosy Diary — confirmez votre adresse',
    login: 'Cosy Diary — votre code de connexion',
    email: 'Cosy Diary — confirmez votre nouvelle adresse'
};
const INTRO = {
    signup: 'Pour confirmer votre adresse et ouvrir votre journal, saisissez ce code :',
    login: 'Pour vous connecter sur un nouvel appareil, saisissez ce code :',
    email: 'Pour confirmer votre nouvelle adresse email, saisissez ce code :'
};

async function sendCode(to, code, kind) {
    const text = `${INTRO[kind]}\n\n${code}\n\nIl est valable ${CODE_TTL_MIN} minutes. Si vous n'êtes pas à l'origine de cette demande, ignorez ce message : sans ce code, personne ne peut entrer.\n\nCosy Diary`;
    const html = `<div style="font-family:Arial,sans-serif;color:#111;max-width:480px">
        <p>${INTRO[kind]}</p>
        <p style="font-size:32px;font-weight:bold;letter-spacing:8px;color:#A4133C;margin:24px 0">${code}</p>
        <p style="color:#555">Il est valable ${CODE_TTL_MIN} minutes. Si vous n'êtes pas à l'origine de cette demande, ignorez ce message : sans ce code, personne ne peut entrer.</p>
        <p style="color:#555">Cosy Diary</p></div>`;
    await mailer.send({ to, subject: `${SUBJECT[kind]} : ${code}`, text, html });
}

/** Nouveau défi : envoie un code et renvoie son identifiant (à présenter avec le code) */
async function createChallenge(userId, kind, email, payload = null) {
    const id = crypto.randomBytes(16).toString('hex');
    const code = newCode();
    await promisePool.query(
        `INSERT INTO auth_challenges (id, user_id, kind, email, payload, code_hash, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, NOW() + INTERVAL ${CODE_TTL_MIN} MINUTE)`,
        [id, userId, kind, email, payload, codeHash(id, code)]
    );
    // Les anciens défis du même type sont abandonnés
    await promisePool.query('UPDATE auth_challenges SET used_at = NOW() WHERE user_id = ? AND kind = ? AND id <> ? AND used_at IS NULL', [userId, kind, id]);
    await sendCode(email, code, kind);
    return id;
}

/** Renvoyer un code (nouveau code, l'ancien ne vaut plus rien) */
async function resend(id) {
    const [[row]] = await promisePool.query(
        'SELECT id, kind, email, sends FROM auth_challenges WHERE id = ? AND used_at IS NULL AND attempts < ? AND created_at > NOW() - INTERVAL 1 HOUR',
        [String(id), MAX_ATTEMPTS]
    );
    if (!row) return { error: 'Ce code a expiré : recommencez depuis le début.' };
    if (row.sends >= MAX_SENDS) return { error: 'Trop d\'envois : patientez un peu, puis recommencez depuis le début.' };
    const code = newCode();
    await promisePool.query(
        `UPDATE auth_challenges SET code_hash = ?, sends = sends + 1, attempts = 0, expires_at = NOW() + INTERVAL ${CODE_TTL_MIN} MINUTE WHERE id = ?`,
        [codeHash(row.id, code), row.id]
    );
    await sendCode(row.email, code, row.kind);
    return { ok: true };
}

/** Vérifie un code ; renvoie le défi (consommé) ou { error } */
async function verify(id, code, kinds) {
    const clean = String(code || '').replace(/\D/g, '');
    const [[row]] = await promisePool.query(
        'SELECT id, user_id, kind, email, payload, attempts, expires_at < NOW() AS expired FROM auth_challenges WHERE id = ? AND used_at IS NULL',
        [String(id)]
    );
    if (!row || !kinds.includes(row.kind) || row.expired || row.attempts >= MAX_ATTEMPTS) {
        return { error: 'Ce code a expiré. Demandez-en un nouveau.', expired: true };
    }
    const a = Buffer.from(codeHash(row.id, clean));
    const b = Buffer.from((await promisePool.query('SELECT code_hash FROM auth_challenges WHERE id = ?', [row.id]))[0][0].code_hash);
    if (clean.length !== 6 || !crypto.timingSafeEqual(a, b)) {
        await promisePool.query('UPDATE auth_challenges SET attempts = attempts + 1 WHERE id = ?', [row.id]);
        const left = MAX_ATTEMPTS - row.attempts - 1;
        return { error: left > 0 ? `Code incorrect. Encore ${left} essai${left > 1 ? 's' : ''}.` : 'Code incorrect. Demandez-en un nouveau.', expired: left <= 0 };
    }
    // Consommé de façon atomique : deux validations simultanées ne passent pas toutes les deux
    const [r] = await promisePool.query('UPDATE auth_challenges SET used_at = NOW() WHERE id = ? AND used_at IS NULL', [row.id]);
    if (!r.affectedRows) return { error: 'Ce code a déjà été utilisé.', expired: true };
    return { challenge: row };
}

// ---------- Appareils de confiance ----------
function cookieOptions(req) {
    return {
        httpOnly: true,
        secure: process.env.COOKIE_SECURE === 'false' ? false : (req.secure || process.env.NODE_ENV === 'production' || process.env.COOKIE_SECURE === 'true'),
        sameSite: 'lax',
        path: '/api/auth',
        maxAge: TRUST_DAYS * 86400000
    };
}

async function trustDevice(req, res, userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    await promisePool.query(
        `INSERT INTO trusted_devices (user_id, token_hash, user_agent, expires_at) VALUES (?, ?, ?, NOW() + INTERVAL ${TRUST_DAYS} DAY)`,
        [userId, sha256(token), String(req.headers['user-agent'] || '').slice(0, 255)]
    );
    res.cookie(TRUST_COOKIE, token, cookieOptions(req));
}

async function isTrusted(req, userId) {
    const token = req.cookies?.[TRUST_COOKIE];
    if (!token || typeof token !== 'string' || token.length > 100) return false;
    const [r] = await promisePool.query(
        'UPDATE trusted_devices SET last_used_at = NOW() WHERE user_id = ? AND token_hash = ? AND expires_at > NOW()',
        [userId, sha256(token)]
    );
    return r.affectedRows > 0;
}

async function forgetDevices(userId) {
    await promisePool.query('DELETE FROM trusted_devices WHERE user_id = ?', [userId]);
}

/** Ménage : défis et appareils expirés */
async function purge() {
    await promisePool.query('DELETE FROM auth_challenges WHERE created_at < NOW() - INTERVAL 1 DAY');
    await promisePool.query('DELETE FROM trusted_devices WHERE expires_at < NOW()');
    await promisePool.query('DELETE FROM password_resets WHERE expires_at < NOW() - INTERVAL 1 DAY');
}

module.exports = {
    enabled, maskEmail, createChallenge, resend, verify,
    trustDevice, isTrusted, forgetDevices, purge, TRUST_COOKIE
};
