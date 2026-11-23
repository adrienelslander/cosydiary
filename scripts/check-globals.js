#!/usr/bin/env node
/**
 * Les scripts de public/js/app partagent la même portée globale : deux
 * déclarations du même nom au premier niveau cassent l'application
 * (« Identifier has already been declared »). ESLint ne le voit pas.
 */
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'public', 'js', 'app');
const seen = new Map();
let errors = 0;
for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
    const lines = fs.readFileSync(path.join(dir, file), 'utf8').split('\n');
    lines.forEach((line, i) => {
        const m = /^(?:const|let|var|function|async function|class)\s+([A-Za-z_$][\w$]*)/.exec(line);
        if (!m) return;
        const where = `${file}:${i + 1}`;
        if (seen.has(m[1])) {
            console.error(`Nom global déclaré deux fois : ${m[1]} (${seen.get(m[1])} et ${where})`);
            errors++;
        } else seen.set(m[1], where);
    });
}
if (errors) process.exit(1);
console.log(`Noms globaux : ${seen.size}, aucun doublon.`);
