#!/usr/bin/env node
/**
 * Envoie une alerte à l'administrateur (e-mail si configuré + notification).
 * Utilisé par scripts/watchdog.sh :  node scripts/alert.js <clé> "<sujet>" "<message>"
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

(async () => {
    const [key = 'alert', subject = 'alerte', text = ''] = process.argv.slice(2);
    try { await require('../lib/push').init(); } catch (e) { /* base injoignable : e-mail seulement */ }
    await require('../lib/alerts').alertAdmin(key, subject, text);
    setTimeout(() => process.exit(0), 500);
})().catch((e) => { console.error(e.message); process.exit(1); });
