#!/usr/bin/env node
/**
 * Réinitialiser le mot de passe d'un compte (en cas d'oubli).
 * Usage, sur le serveur, dans le dossier de l'application :
 *     node scripts/reset-password.js email@exemple.fr
 * Le nouveau mot de passe est demandé de façon masquée.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const bcrypt = require('bcrypt');
const readline = require('readline');
const { promisePool } = require('../config/db');

function askHidden(question) {
    return new Promise((resolve) => {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
        rl._writeToOutput = (s) => { if (s.includes(question)) process.stdout.write(s); };
        rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
    });
}

(async () => {
    const email = String(process.argv[2] || '').trim().toLowerCase();
    if (!email) {
        console.log('Usage : node scripts/reset-password.js email@exemple.fr');
        process.exit(1);
    }
    const [users] = await promisePool.query('SELECT id, username FROM users WHERE email = ?', [email]);
    if (!users.length) {
        console.error(`❌ Aucun compte avec l'email ${email}`);
        process.exit(1);
    }
    const pw = await askHidden(`Nouveau mot de passe pour ${users[0].username} : `);
    const confirm = await askHidden('Confirmation : ');
    if (pw.length < 8) { console.error('❌ 8 caractères minimum.'); process.exit(1); }
    if (pw !== confirm) { console.error('❌ Les mots de passe ne correspondent pas.'); process.exit(1); }
    await promisePool.query('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', [await bcrypt.hash(pw, 12), users[0].id]);
    console.log(`✅ Mot de passe de ${users[0].username} modifié.`);
    process.exit(0);
})().catch((e) => { console.error('❌', e.message); process.exit(1); });
