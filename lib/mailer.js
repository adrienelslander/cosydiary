/**
 * Envoi d'e-mails (facultatif) : actif seulement si SMTP_HOST est défini dans .env.
 *   SMTP_HOST, SMTP_PORT (587), SMTP_SECURE (false), SMTP_USER, SMTP_PASS, SMTP_FROM
 * Sans configuration, les fonctions qui en dépendent l'indiquent à l'utilisateur.
 */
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

const enabled = () => !!transport;

async function send({ to, subject, text, html }) {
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
