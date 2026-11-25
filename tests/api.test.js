/**
 * Tests d'intégration de l'API, sur une VRAIE base MariaDB/MySQL de test (vidée au début).
 *   TEST_DB_HOST, TEST_DB_PORT, TEST_DB_USER, TEST_DB_PASSWORD, TEST_DB_NAME (défaut : cosydiary_test)
 * Sans base accessible, les tests sont ignorés (et non échoués).
 */
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mysql = require('mysql2/promise');

const DB = {
    host: process.env.TEST_DB_HOST || '127.0.0.1',
    port: Number(process.env.TEST_DB_PORT || 3306),
    user: process.env.TEST_DB_USER || 'root',
    password: process.env.TEST_DB_PASSWORD || '',
    database: process.env.TEST_DB_NAME || 'cosydiary_test'
};
const PORT = 46000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const UPLOADS = fs.mkdtempSync(path.join(os.tmpdir(), 'cosy-uploads-'));
let server;
let available = true;

/** Petit client HTTP qui garde le cookie de session, comme un navigateur */
function client() {
    let cookie = '';
    return async (p, { method = 'GET', body, form, origin = BASE } = {}) => {
        const headers = { origin };
        if (cookie) headers.cookie = cookie;
        let payload;
        if (form) payload = form;
        else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
        const res = await fetch(BASE + p, { method, headers, body: payload, redirect: 'manual' });
        const set = res.headers.get('set-cookie');
        if (set) cookie = set.split(';')[0];
        const text = await res.text();
        let data = null;
        try { data = JSON.parse(text); } catch (e) { data = text; }
        return { status: res.status, data, cookie: () => cookie };
    };
}

test.before(async () => {
    try {
        const conn = await mysql.createConnection({ ...DB, database: undefined });
        await conn.query(`DROP DATABASE IF EXISTS \`${DB.database}\``);
        await conn.query(`CREATE DATABASE \`${DB.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
        await conn.end();
    } catch (e) {
        available = false;
        console.warn(`⚠️  Base de test indisponible (${e.message}) : tests d'intégration ignorés.`);
        return;
    }
    server = spawn(process.execPath, ['server.js'], {
        cwd: path.join(__dirname, '..'),
        env: {
            ...process.env,
            PORT: String(PORT), NODE_ENV: 'test', TZ: 'Europe/Paris',
            DB_HOST: DB.host, DB_PORT: String(DB.port), DB_USER: DB.user, DB_PASSWORD: DB.password, DB_NAME: DB.database,
            JWT_SECRET: 'secret-de-test-tres-long-et-aleatoire',
            UPLOAD_DIR: UPLOADS, BACKUP_DISABLED: 'true', REGISTRATION: 'invite'
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let log = '';
    server.stdout.on('data', d => { log += d; });
    server.stderr.on('data', d => { log += d; });
    for (let i = 0; i < 60; i++) {
        try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch (e) { /* démarrage */ }
        await new Promise(r => setTimeout(r, 250));
    }
    throw new Error(`Le serveur ne démarre pas :\n${log}`);
});

test.after(() => {
    server?.kill();
    fs.rmSync(UPLOADS, { recursive: true, force: true });
});

const adrien = client();
const hannah = client();
const intrus = client();
const ctx = {};

test('le premier compte peut s\'inscrire, les suivants seulement sur invitation', async (t) => {
    if (!available) return t.skip();
    let r = await adrien('/api/auth/register', { method: 'POST', body: { email: 'adrien@test.fr', username: 'Adrien', password: 'motdepasse1', confirmPassword: 'motdepasse1' } });
    assert.strictEqual(r.status, 201);
    assert.ok(!('token' in r.data), 'le jeton n\'est jamais renvoyé au JavaScript');
    assert.match(r.cookie(), /^token=/);

    r = await intrus('/api/auth/register', { method: 'POST', body: { email: 'x@test.fr', username: 'X', password: 'motdepasse1', confirmPassword: 'motdepasse1' } });
    assert.strictEqual(r.status, 403);
});

test('invitation : la personne invitée est reliée dès son inscription', async (t) => {
    if (!available) return t.skip();
    const inv = await adrien('/api/auth/invitations', { method: 'POST' });
    assert.strictEqual(inv.status, 200);
    const r = await hannah('/api/auth/register', { method: 'POST', body: { email: 'hannah@test.fr', username: 'Hannah', password: 'motdepasse2', confirmPassword: 'motdepasse2', invite: inv.data.token } });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.data.user.partner.username, 'Adrien');
    const again = await intrus('/api/auth/register', { method: 'POST', body: { email: 'y@test.fr', username: 'Y', password: 'motdepasse1', confirmPassword: 'motdepasse1', invite: inv.data.token } });
    assert.strictEqual(again.status, 400, 'une invitation ne sert qu\'une fois');
});

test('requête venant d\'un autre site refusée (CSRF)', async (t) => {
    if (!available) return t.skip();
    const r = await adrien('/api/wishes', { method: 'POST', body: { title: 'x' }, origin: 'https://site-malveillant.example' });
    assert.strictEqual(r.status, 403);
});

test('photo : GPS retiré, accès réservé au couple', async (t) => {
    if (!available) return t.skip();
    // JPEG minimal avec GPS (même construction que les tests unitaires)
    const { stripLocation } = require('../lib/privacy');
    const tiff = Buffer.alloc(80);
    tiff.write('II', 0, 'latin1'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
    tiff.writeUInt16LE(1, 8); tiff.writeUInt16LE(0x8825, 10); tiff.writeUInt16LE(4, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt32LE(26, 18);
    tiff.writeUInt16LE(1, 26); tiff.writeUInt16LE(1, 28); tiff.writeUInt16LE(2, 30); tiff.writeUInt32LE(2, 32); tiff.write('N\0', 36, 'latin1');
    const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
    const head = Buffer.alloc(4); head.writeUInt16BE(0xFFE1, 0); head.writeUInt16BE(exif.length + 2, 2);
    const jpeg = Buffer.concat([Buffer.from([0xFF, 0xD8]), head, exif, Buffer.from([0xFF, 0xDA, 0, 2, 1, 0xFF, 0xD9])]);
    assert.strictEqual(stripLocation(jpeg).changed, true);

    const form = new FormData();
    form.append('photos', new Blob([jpeg], { type: 'image/jpeg' }), 'vacances.jpg');
    form.append('meta', JSON.stringify([{ caption: 'Vacances', takenAt: '2024-07-14' }]));
    const up = await adrien('/api/photos', { method: 'POST', form });
    assert.strictEqual(up.status, 201);
    ctx.photo = up.data;

    const saved = fs.readFileSync(path.join(UPLOADS, up.data.filename));
    assert.strictEqual(stripLocation(saved).changed, false, 'plus aucune position dans le fichier enregistré');

    assert.strictEqual((await hannah(`/uploads/${up.data.filename}`)).status, 200, 'la partenaire voit la photo');
    assert.strictEqual((await intrus(`/uploads/${up.data.filename}`)).status, 401, 'sans session : refusé');

    const list = await hannah('/api/photos');
    assert.strictEqual(list.data[0].display_date, '2024-07-14');
});

test('réactions : une par personne, réservées au couple ; réponse vérifiée', async (t) => {
    if (!available) return t.skip();
    const m = await adrien('/api/chat/messages', { method: 'POST', body: { content: 'Bonjour' } });
    assert.strictEqual(m.status, 201);
    const r = await hannah('/api/chat/messages', { method: 'POST', body: { content: 'Salut', replyTo: m.data.id } });
    assert.strictEqual(r.data.reply_to, m.data.id);
    assert.strictEqual(r.data.reply_content, 'Bonjour');
    const ok = await hannah(`/api/reactions/message/${m.data.id}`, { method: 'PUT', body: { reaction: 'wow' } });
    assert.strictEqual(ok.status, 200);
    await hannah(`/api/reactions/message/${m.data.id}`, { method: 'PUT', body: { reaction: 'haha' } });
    const combo = await hannah(`/api/reactions/message/${m.data.id}/hearts`, { method: 'POST', body: { add: 4 } });
    assert.deepStrictEqual(combo.data.reactions.map(x => [x.reaction, x.count]), [['heart', 4]], 'une seule réaction, remplacée');
    assert.strictEqual((await hannah(`/api/reactions/message/${m.data.id}`, { method: 'PUT', body: { reaction: 'nope' } })).status, 400);
    assert.ok([401, 404].includes((await intrus(`/api/reactions/message/${m.data.id}`, { method: 'PUT', body: { reaction: 'wow' } })).status), 'hors du couple : refusé');
    const photo = await adrien(`/api/reactions/photo/${ctx.photo.id}`, { method: 'PUT', body: { reaction: 'fire' } });
    assert.strictEqual(photo.status, 200);
    assert.strictEqual((await hannah('/api/photos')).data[0].reactions[0].reaction, 'fire');
    const list = (await adrien('/api/chat/messages')).data.messages;
    assert.strictEqual(list.find(x => x.id === m.data.id).reactions[0].count, 4);
    assert.notStrictEqual((await intrus('/api/chat/messages', { method: 'POST', body: { content: 'x', replyTo: m.data.id } })).status, 201);
});

test('flèches dessinées : entre deux messages du couple, effaçables par leur seul auteur', async (t) => {
    if (!available) return t.skip();
    const m1 = await adrien('/api/chat/messages', { method: 'POST', body: { content: 'Premier' } });
    const m2 = await hannah('/api/chat/messages', { method: 'POST', body: { content: 'Second' } });
    const shape = { a: [0.1, 0.5], b: [0.8, 0.5], w: 390, dy: -80, p: [[0.7, 0], [0.4, -30], [0.5, -60], [0.2, -80]] };
    const add = await hannah('/api/chat/arrows', { method: 'POST', body: { from: m2.data.id, to: m1.data.id, shape } });
    assert.strictEqual(add.status, 201);
    assert.strictEqual(add.data.from_id, m2.data.id);
    assert.deepStrictEqual((await adrien('/api/chat/arrows')).data.arrows.map(a => a.id), [add.data.id], 'visible des deux');
    assert.strictEqual((await hannah('/api/chat/arrows', { method: 'POST', body: { from: m2.data.id, to: m2.data.id, shape } })).status, 400, 'pas vers soi-même');
    assert.strictEqual((await hannah('/api/chat/arrows', { method: 'POST', body: { from: m2.data.id, to: m1.data.id, shape: { ...shape, p: [[0, 0]] } } })).status, 400, 'tracé invalide');
    assert.notStrictEqual((await intrus('/api/chat/arrows', { method: 'POST', body: { from: m2.data.id, to: m1.data.id, shape } })).status, 201, 'hors du couple');
    assert.strictEqual((await adrien(`/api/chat/arrows/${add.data.id}`, { method: 'DELETE' })).status, 403, 'seul son auteur peut l\'effacer');
    assert.strictEqual((await hannah(`/api/chat/arrows/${add.data.id}`, { method: 'DELETE' })).status, 204);
    assert.strictEqual((await adrien('/api/chat/arrows')).data.arrows.length, 0);
    // Message supprimé : ses flèches partent avec lui
    const again = await hannah('/api/chat/arrows', { method: 'POST', body: { from: m2.data.id, to: m1.data.id, shape } });
    assert.strictEqual(again.status, 201);
    await hannah(`/api/chat/messages/${m2.data.id}`, { method: 'DELETE' });
    assert.strictEqual((await adrien('/api/chat/arrows')).data.arrows.length, 0);
});

test('humeur : enregistrée, signalée dans la conversation, regroupée si rapprochée', async (t) => {
    if (!available) return t.skip();
    const a = await adrien('/api/chat/mood', { method: 'POST', body: { mood: 'calm' } });
    assert.strictEqual(a.status, 201);
    assert.strictEqual(a.data.kind, 'mood');
    const b = await adrien('/api/chat/mood', { method: 'POST', body: { mood: 'joy' } });
    assert.strictEqual(b.data.merged, true);
    assert.strictEqual(b.data.id, a.data.id);
    const moods = (await hannah('/api/chat/moods')).data.moods;
    assert.strictEqual(moods.find(x => x.mood).mood, 'joy');
    assert.strictEqual((await adrien('/api/chat/mood', { method: 'POST', body: { mood: 'nope' } })).status, 400);
});

test('corbeille : suppression réversible puis effacement définitif', async (t) => {
    if (!available) return t.skip();
    const del = await hannah(`/api/photos/${ctx.photo.id}`, { method: 'DELETE' });
    assert.strictEqual(del.status, 200);
    assert.strictEqual((await adrien('/api/photos')).data.length, 0);
    const trash = await adrien('/api/trash');
    assert.strictEqual(trash.data.items.length, 1);
    assert.strictEqual(trash.data.items[0].deleted_by_name, 'Hannah');
    assert.strictEqual((await adrien(`/api/trash/photo/${ctx.photo.id}/restore`, { method: 'POST' })).status, 200);
    assert.strictEqual((await adrien('/api/photos')).data.length, 1);
    await adrien(`/api/photos/${ctx.photo.id}`, { method: 'DELETE' });
    assert.strictEqual((await adrien(`/api/trash/photo/${ctx.photo.id}`, { method: 'DELETE' })).status, 204);
    assert.ok(!fs.existsSync(path.join(UPLOADS, ctx.photo.filename)), 'fichier effacé du disque');
});

test('déliaison : chacun garde une copie des souvenirs', async (t) => {
    if (!available) return t.skip();
    await adrien('/api/activities', { method: 'POST', body: { activite: 'Pique-nique', date: '2025-06-01' } });
    await adrien('/api/wishes', { method: 'POST', body: { title: 'Voyage en Islande' } });
    const r = await hannah('/api/auth/unlink-partner', { method: 'POST', body: { keepCopy: true } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.user.partnerId, null);
    assert.strictEqual((await hannah('/api/activities')).data.length, 1);
    assert.strictEqual((await adrien('/api/activities')).data.length, 1);
    assert.strictEqual((await hannah('/api/wishes')).data.length, 1);
});

test('liaison par code : il faut l\'accord de l\'autre', async (t) => {
    if (!available) return t.skip();
    const me = await adrien('/api/auth/me');
    const req = await hannah('/api/auth/link-requests', { method: 'POST', body: { coupleCode: me.data.user.coupleCode } });
    assert.strictEqual(req.status, 202);
    assert.strictEqual((await hannah('/api/auth/me')).data.user.partnerId, null, 'pas lié tant que non accepté');
    const pending = await adrien('/api/auth/link-requests');
    assert.strictEqual(pending.data.incoming.length, 1);
    const ok = await adrien(`/api/auth/link-requests/${pending.data.incoming[0].id}/accept`, { method: 'POST' });
    assert.strictEqual(ok.data.user.partner.username, 'Hannah');
    // Les deux copies sont réunies dans le couple commun
    assert.strictEqual((await hannah('/api/activities')).data.length, 2);
});

test('changer de mot de passe déconnecte les autres appareils', async (t) => {
    if (!available) return t.skip();
    const autreAppareil = client();
    await autreAppareil('/api/auth/login', { method: 'POST', body: { email: 'adrien@test.fr', password: 'motdepasse1' } });
    assert.strictEqual((await autreAppareil('/api/auth/me')).status, 200);
    const r = await adrien('/api/auth/change-password', { method: 'POST', body: { currentPassword: 'motdepasse1', newPassword: 'nouveaumdp1' } });
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await adrien('/api/auth/me')).status, 200, 'cet appareil reste connecté');
    assert.strictEqual((await autreAppareil('/api/auth/me')).status, 401, 'les autres sont déconnectés');
});

test('changer d\'email exige le mot de passe', async (t) => {
    if (!available) return t.skip();
    const r = await adrien('/api/auth/profile', { method: 'PUT', body: { username: 'Adrien', email: 'nouveau@test.fr' } });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.data.needPassword, true);
});

test('santé publique sans détail de version', async (t) => {
    if (!available) return t.skip();
    const r = await intrus('/api/health');
    assert.deepStrictEqual(r.data, { status: 'ok' });
});

test('notifications : seuls les vrais services de notification sont acceptés', async (t) => {
    if (!available) return t.skip();
    const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
    for (const endpoint of ['http://127.0.0.1:3306/x', 'https://localhost/x', 'https://evil.example/push', 'https://fcm.googleapis.com.evil.example/x']) {
        const r = await adrien('/api/push/subscribe', { method: 'POST', body: { subscription: { endpoint, keys } } });
        assert.strictEqual(r.status, 400, `refusé : ${endpoint}`);
    }
    const ok = await adrien('/api/push/subscribe', { method: 'POST', body: { subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys } } });
    assert.strictEqual(ok.status, 200);
});

test('types inconnus ou hérités refusés proprement', async (t) => {
    if (!available) return t.skip();
    for (const type of ['constructor', '__proto__', 'toString']) {
        assert.strictEqual((await adrien(`/api/reactions/${type}/1`, { method: 'PUT', body: { reaction: 'wow' } })).status, 400);
        assert.strictEqual((await adrien(`/api/trash/${type}/1/restore`, { method: 'POST' })).status, 400);
    }
});

test('suppression du compte : mot de passe exigé ; en couple, l\'autre garde le journal', async (t) => {
    if (!available) return t.skip();
    const before = (await adrien('/api/activities')).data.length;
    assert.ok(before > 0);
    assert.strictEqual((await hannah('/api/auth/delete-account', { method: 'POST', body: { password: 'mauvais' } })).status, 400);
    const del = await hannah('/api/auth/delete-account', { method: 'POST', body: { password: 'motdepasse2' } });
    assert.strictEqual(del.status, 200);
    assert.strictEqual((await hannah('/api/auth/me')).status, 401, 'session fermée');
    assert.strictEqual((await hannah('/api/auth/login', { method: 'POST', body: { email: 'hannah@test.fr', password: 'motdepasse2' } })).status, 401, 'plus de connexion possible');
    const me = (await adrien('/api/auth/me')).data.user;
    assert.strictEqual(me.partnerId, null, 'Adrien est délié');
    assert.strictEqual((await adrien('/api/activities')).data.length, before, 'le journal reste à Adrien');
});
