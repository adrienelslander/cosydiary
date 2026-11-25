/**
 * Envoi d'e-mails : actif si SMTP_HOST est défini dans .env.
 *   SMTP_HOST, SMTP_PORT (587), SMTP_SECURE (false), SMTP_USER, SMTP_PASS, SMTP_FROM
 * MAIL_OUTBOX=/un/dossier : au lieu d'envoyer, chaque e-mail est écrit dans ce dossier
 * (tests automatiques, essais en local). Jamais en production.
 * Sans configuration, les fonctions qui en dépendent l'indiquent à l'utilisateur.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const nodemailer = require('nodemailer');

let transport = null;
if (process.env.SMTP_HOST) {
    transport = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === 'true',
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined
    });
}
const outbox = process.env.NODE_ENV !== 'production' && process.env.MAIL_OUTBOX ? process.env.MAIL_OUTBOX : null;

const enabled = () => !!transport || !!outbox;

async function send({ to, subject, text, html }) {
    if (outbox) {
        fs.mkdirSync(outbox, { recursive: true });
        const file = path.join(outbox, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`);
        fs.writeFileSync(file, JSON.stringify({ to, subject, text }));
        return;
    }
    if (!transport) throw new Error('E-mail non configuré');
    await transport.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to,
        subject,
        text,
        html
    });
}

module.exports = { enabled, send };
