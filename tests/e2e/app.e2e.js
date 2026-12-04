/* global localStorage, window, document, state, openActivityModal -- code exécuté dans le navigateur */
/**
 * Tests de bout en bout dans un vrai navigateur (Playwright + Chromium), avec deux
 * personnes connectées en même temps : parcours principaux, temps réel, hors ligne,
 * écran d'installation sur téléphone et accessibilité (axe-core).
 *
 *   npm run test:e2e
 *
 * Prérequis (une fois) : npm i --no-save playwright && npx playwright install chromium
 * (ou PLAYWRIGHT_PATH=/chemin/vers/playwright si Playwright est installé ailleurs)
 * Base MariaDB/MySQL de test : mêmes variables que les tests d'API (TEST_DB_*) ;
 * la base « cosydiary_e2e » est recréée à chaque lancement.
 * Sans navigateur ou sans base, les tests sont ignorés (et non échoués).
 */
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mysql = require('mysql2/promise');

let playwright = null;
for (const name of [process.env.PLAYWRIGHT_PATH, 'playwright', '@playwright/test'].filter(Boolean)) {
    try { playwright = require(name); break; } catch (e) { /* suivant */ }
}
let axeSource = null;
try { axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8'); } catch (e) { /* facultatif */ }

const DB = {
    host: process.env.TEST_DB_HOST || '127.0.0.1',
    port: Number(process.env.TEST_DB_PORT || 3306),
    user: process.env.TEST_DB_USER || 'root',
    password: process.env.TEST_DB_PASSWORD || '',
    database: process.env.TEST_E2E_DB_NAME || 'cosydiary_e2e'
};
const PORT = 47000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
const UPLOADS = fs.mkdtempSync(path.join(os.tmpdir(), 'cosy-e2e-'));
let server; let browser; let db; let skip = null;
let adrien; let hannah;

const sql = async (q, p) => (await db.query(q, p))[0];
const wait = (ms) => new Promise(r => setTimeout(r, ms));

async function waitFor(fn, timeout = 8000) {
    const end = Date.now() + timeout;
    let last;
    while (Date.now() < end) {
        try { last = await fn(); if (last) return last; } catch (e) { /* encore */ }
        await wait(150);
    }
    return last;
}

/** Contexte de navigateur « application installée » (sans écran d'installation ni visite guidée) */
async function openApp(email, password, options = {}) {
    const context = await browser.newContext({ locale: 'fr-FR', ...options });
    await context.addInitScript(() => {
        localStorage.setItem('cosy-web', '1');
        for (let i = 1; i < 10; i++) localStorage.setItem(`cosy-tour-v1:${i}`, '1');
    });
    const page = await context.newPage();
    page.errors = [];
    page.on('pageerror', e => page.errors.push(e.message));
    await page.goto(`${BASE}/login.html`);
    await page.fill('#email', email);
    await page.fill('#password', password);
    await page.click('button[type=submit]');
    await page.waitForURL(/\/app/);
    await page.waitForFunction(() => typeof state !== 'undefined' && state.user && state.user.id);
    return page;
}

test.before(async () => {
    if (!playwright) { skip = 'Playwright absent (npm i --no-save playwright && npx playwright install chromium)'; return; }
    try {
        const conn = await mysql.createConnection({ ...DB, database: undefined });
        await conn.query(`DROP DATABASE IF EXISTS \`${DB.database}\``);
        await conn.query(`CREATE DATABASE \`${DB.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
        await conn.end();
    } catch (e) { skip = `base de test indisponible (${e.message})`; return; }
    try { browser = await playwright.chromium.launch(); } catch (e) { skip = `navigateur indisponible (${e.message.split('\n')[0]})`; return; }

    server = spawn(process.execPath, ['server.js'], {
        cwd: path.join(__dirname, '..', '..'),
        env: {
            ...process.env, PORT: String(PORT), NODE_ENV: 'test', TZ: 'Europe/Paris',
            DB_HOST: DB.host, DB_PORT: String(DB.port), DB_USER: DB.user, DB_PASSWORD: DB.password, DB_NAME: DB.database,
            JWT_SECRET: 'secret-de-test-e2e-tres-long-et-aleatoire', UPLOAD_DIR: UPLOADS,
            BACKUP_DISABLED: 'true', REGISTRATION: 'invite', GEOCODING: 'false', RELEASE_NOTIFY: 'false'
        },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let log = '';
    server.stdout.on('data', d => { log += d; if (process.env.E2E_LOG) process.stderr.write(d); });
    server.stderr.on('data', d => { log += d; if (process.env.E2E_LOG) process.stderr.write(d); });
    if (!(await waitFor(async () => (await fetch(`${BASE}/api/health`)).ok, 20000))) throw new Error(`Le serveur ne démarre pas :\n${log}`);
    db = await mysql.createConnection(DB);

    // Deux comptes reliés (le premier s'inscrit, il invite le second)
    const call = async (p, body, cookie) => {
        const r = await fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body || {}) });
        return { data: await r.json(), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
    };
    const a = await call('/api/auth/register', { email: 'adrien@e2e.test', username: 'Adrien', password: 'motdepasse1', confirmPassword: 'motdepasse1' });
    const inv = await call('/api/auth/invitations', {}, a.cookie);
    await call('/api/auth/register', { email: 'hannah@e2e.test', username: 'Hannah', password: 'motdepasse2', confirmPassword: 'motdepasse2', invite: inv.data.token });

    adrien = await openApp('adrien@e2e.test', 'motdepasse1', { ...playwright.devices['iPhone 13'] });
    hannah = await openApp('hannah@e2e.test', 'motdepasse2', { viewport: { width: 1280, height: 860 } });
});

test.after(async () => {
    await browser?.close();
    await db?.end();
    server?.kill();
    fs.rmSync(UPLOADS, { recursive: true, force: true });
});

test('souvenir : ajout depuis le journal', async (t) => {
    if (skip) return t.skip(skip);
    await adrien.goto(`${BASE}/app#journal`);
    await adrien.waitForFunction(() => Array.isArray(state.activities));
    await adrien.evaluate(() => openActivityModal());
    await adrien.waitForSelector('#activityModal.open #acTitle', { state: 'visible' });
    await adrien.fill('#acTitle', 'Pique-nique de test');
    await adrien.fill('#acPlace', 'Annecy');
    await adrien.click('#acSave');
    await adrien.waitForSelector('.activity-title:text("Pique-nique de test")');
    const row = await waitFor(async () => (await sql('SELECT lieu FROM activities WHERE activite = ?', ['Pique-nique de test']))[0]);
    assert.strictEqual(row?.lieu, 'Annecy');
});

test('messages : temps réel, flèche dessinée, double-tap cœur en combo, réaction', async (t) => {
    if (skip) return t.skip(skip);
    await adrien.goto(`${BASE}/app#chat`);
    await hannah.goto(`${BASE}/app#chat`);
    await adrien.waitForSelector('#chatInput');
    await adrien.fill('#chatInput', 'Coucou en direct');
    await adrien.click('#chatSend');
    await hannah.waitForSelector('.msg.them .bubble:text("Coucou en direct")');

    // Hannah écrit, puis relie son message à celui d'Adrien par une flèche dessinée (avec une boucle)
    await hannah.fill('#chatInput', 'Coucou toi');
    await hannah.keyboard.press('Enter');
    await adrien.waitForSelector('.msg.them .bubble:text("Coucou toi")');
    await hannah.waitForSelector('.msg.me[data-msg] .bubble:text("Coucou toi")');
    await hannah.waitForFunction(() => /^\d+$/.test([...document.querySelectorAll('.msg.me[data-msg]')].pop().dataset.msg));
    const box = async (sel) => (await hannah.locator(sel).last().boundingBox());
    const from = await box('.msg.me .bubble');
    const to = await box('.msg.them .bubble');
    const sx = from.x + 8, sy = from.y + from.height / 2;
    const ex = to.x + to.width / 2, ey = to.y + to.height / 2;
    await hannah.mouse.move(sx, sy);
    await hannah.mouse.down();
    for (let i = 1; i <= 30; i++) {
        const k = i / 30;
        await hannah.mouse.move(sx + (ex - sx) * k - Math.sin(k * Math.PI) * 60 + Math.sin(k * 12) * 10, sy + (ey - sy) * k);
    }
    await hannah.mouse.move(ex, ey);
    await hannah.mouse.up();
    const [orig] = await sql('SELECT id FROM messages WHERE content = ?', ['Coucou en direct']);
    const [mine] = await sql('SELECT id FROM messages WHERE content = ?', ['Coucou toi']);
    const arrow = await waitFor(async () => (await sql('SELECT * FROM chat_arrows'))[0]);
    assert.strictEqual(arrow?.from_id, mine.id, 'la flèche part du message de Hannah');
    assert.strictEqual(arrow.to_id, orig.id, 'et arrive sur celui d\'Adrien');
    await adrien.waitForSelector('#chatBody .chat-arrows .arrow-line', { state: 'attached' }); // en direct chez Adrien
    // Toucher la flèche dans un espace libre : Adrien ne peut pas l'effacer, Hannah si
    const freeSpot = (page) => page.evaluate(() => {
        const path = document.querySelector('#chatBody .chat-arrows .arrow-line');
        const body = document.querySelector('#chatBody');
        const r = body.getBoundingClientRect();
        const len = path.getTotalLength();
        for (let k = 0.5; k < 1; k += 0.02) {
            for (const s of [k, 1 - k]) {
                const p = path.getPointAtLength(len * s);
                const x = r.left + p.x - body.scrollLeft;
                const y = r.top + p.y - body.scrollTop;
                const el = document.elementFromPoint(x, y);
                if (el && !el.closest('.msg-main, .chat-system-in, .qotd-chat, button, a')) return { x, y };
            }
        }
        return null;
    });
    const spotA = await freeSpot(adrien);
    await adrien.mouse.click(spotA.x, spotA.y);
    await wait(200);
    assert.strictEqual(await adrien.locator('#chatBody .arrow-erase').count(), 0, 'seule son autrice peut effacer la flèche');
    await hannah.waitForSelector('#chatBody .chat-arrows .arrow-line', { state: 'attached' });
    const spotH = await freeSpot(hannah);
    await hannah.mouse.click(spotH.x, spotH.y);
    await hannah.click('#chatBody .arrow-erase');
    await waitFor(async () => !(await sql('SELECT id FROM chat_arrows')).length);
    await adrien.waitForSelector('#chatBody .chat-arrows', { state: 'detached' });

    // Adrien : double-tap = cœur, puis des taps en combo → un seul enregistrement, compteur qui monte
    const before = (await sql('SELECT COUNT(*) AS n FROM messages'))[0].n;
    const bubble = adrien.locator('.msg.them .bubble').last();
    await bubble.tap(); await wait(60); await bubble.tap(); await wait(250);
    for (let i = 0; i < 4; i++) { await bubble.tap(); await wait(120); }
    const count = await waitFor(async () => {
        const [r] = await sql("SELECT count FROM reactions WHERE target_type = 'message' AND reaction = 'heart'");
        return r?.count === 5 && r.count;
    });
    assert.strictEqual(count, 5, 'le combo atteint 5 cœurs');
    assert.strictEqual((await sql('SELECT COUNT(*) AS n FROM messages'))[0].n, before, 'aucun message ajouté');
    await hannah.waitForSelector('.msg.me .rx-chip[data-rx="heart"] b:text("5")');

    // Hannah réagit avec un rire à « Coucou en direct »
    const first = hannah.locator('.msg.them').last();
    await first.hover();
    await first.locator('[data-action="rx-pick"]').click();
    await hannah.click('#rxPicker [data-rx="haha"]');
    await adrien.waitForSelector('.msg.me .rx-chip[data-rx="haha"]');
});

test('humeur : message système et humeur affichée chez l\'autre', async (t) => {
    if (skip) return t.skip(skip);
    await adrien.goto(`${BASE}/app#chat`);
    await hannah.goto(`${BASE}/app#chat`);
    await adrien.click('#chatMood');
    await adrien.click('#moodGrid [data-mood="tired"]');
    await hannah.waitForSelector('.mood-row span:text("Adrien est à plat")');
    await hannah.waitForSelector('#chatMoodPill span:text("Fatigue")');
    // Changement rapproché : le même message système est mis à jour
    await adrien.click('#chatMood');
    await adrien.click('#moodGrid [data-mood="joy"]');
    await hannah.waitForSelector('.mood-row span:text("Adrien est de bonne humeur")');
    const rows = await sql("SELECT content FROM messages WHERE kind = 'mood'");
    assert.deepStrictEqual(rows.map(r => r.content), ['joy']);
});

test('question du jour dans la conversation : réponse cachée tant qu\'on n\'a pas répondu', async (t) => {
    if (skip) return t.skip(skip);
    await adrien.goto(`${BASE}/app#chat`);
    await hannah.goto(`${BASE}/app#chat`);
    await adrien.click('.qotd-chat.is-today [data-action="qotd-answer"]');
    await adrien.fill('#chatInput', 'Réponse secrète d\'Adrien');
    await adrien.click('#chatSend');
    await adrien.waitForSelector('.qotd-chat.is-today .qotd-bubble.mine');
    await hannah.waitForSelector('.qotd-chat.is-today .qotd-locked');
    assert.ok(!(await hannah.textContent('#chatBody')).includes('Réponse secrète'), 'pas encore dévoilée');
    await hannah.click('.qotd-chat.is-today [data-action="qotd-answer"]');
    await hannah.fill('#chatInput', 'Celle d\'Hannah');
    await hannah.click('#chatSend');
    await hannah.waitForSelector('.qotd-chat.is-today .qotd-bubble:has-text("Réponse secrète d\'Adrien")');
    await adrien.waitForSelector('.qotd-chat.is-today .qotd-bubble:has-text("Celle d\'Hannah")');
    const [count] = await sql('SELECT COUNT(*) AS n FROM messages WHERE content LIKE ?', ['%secrète%']);
    assert.strictEqual(count.n, 0, 'la réponse n\'est pas envoyée comme un simple message');
});

test('hors ligne : le message attend puis part au retour du réseau', async (t) => {
    if (skip) return t.skip(skip);
    await adrien.goto(`${BASE}/app#chat`);
    await adrien.waitForSelector('#chatInput');
    await adrien.context().setOffline(true);
    await adrien.fill('#chatInput', 'Écrit sans réseau');
    await adrien.click('#chatSend');
    await adrien.waitForSelector('.msg-status.queued');
    assert.strictEqual((await sql('SELECT COUNT(*) AS n FROM messages WHERE content = ?', ['Écrit sans réseau']))[0].n, 0);
    await adrien.context().setOffline(false);
    const sent = await waitFor(async () => (await sql('SELECT COUNT(*) AS n FROM messages WHERE content = ?', ['Écrit sans réseau']))[0].n === 1, 15000);
    assert.ok(sent, 'envoyé au retour du réseau');
});

test('films : ajout, coché « vu », une note chacun', async (t) => {
    if (skip) return t.skip(skip);
    await adrien.goto(`${BASE}/app#films`);
    await hannah.goto(`${BASE}/app#films`);
    await adrien.fill('#filmTitle', 'Le film du dimanche');
    await adrien.click('#filmForm button[type=submit]');
    await hannah.waitForSelector('.film-card:has-text("Le film du dimanche")');
    await adrien.click('.film-card:has-text("Le film du dimanche") .film-seen-btn');
    await adrien.click('#frStars [data-star="4"]');
    await adrien.fill('#frComment', 'Très chouette');
    await adrien.click('#filmRateForm button[type=submit]');
    await hannah.waitForSelector('.film-card-seen [data-action="film-rate"]');
    await hannah.click('.film-card-seen [data-action="film-rate"]');
    await hannah.click('#frStars [data-star="5"]');
    await hannah.click('#filmRateForm button[type=submit]');
    await adrien.waitForSelector('.film-avg:has-text("4,5")');
    const [row] = await sql('SELECT COUNT(*) AS n FROM film_ratings');
    assert.strictEqual(row.n, 2, 'une note chacun');
});

test('téléphone dans le navigateur : écran « Installez l\'application »', async (t) => {
    if (skip) return t.skip(skip);
    const context = await browser.newContext({ ...playwright.devices['iPhone 13'], locale: 'fr-FR' });
    const page = await context.newPage();
    await page.goto(`${BASE}/login.html`);
    await page.waitForSelector('#installGate');
    assert.ok(!(await page.isVisible('#loginForm')), 'le formulaire n\'est pas accessible');
    await context.close();
});

test('accessibilité : aucune violation axe-core sur les pages principales', async (t) => {
    if (skip) return t.skip(skip);
    if (!axeSource) return t.skip('axe-core absent (npm i -D axe-core)');
    const problems = [];
    for (const pg of ['home', 'journal', 'album', 'envies', 'films', 'chat', 'nous', 'profile']) {
        await hannah.goto(`${BASE}/app#${pg}`);
        await wait(700);
        await hannah.addScriptTag({ content: axeSource });
        const v = await hannah.evaluate(async () => (await window.axe.run(document)).violations.map(x => `${x.id} : ${x.nodes.map(n => n.target.join(' ')).join(', ')}`));
        if (v.length) problems.push(`${pg} : ${v.join(', ')}`);
    }
    assert.deepStrictEqual(problems, []);
});

test('aucune erreur JavaScript pendant les parcours', async (t) => {
    if (skip) return t.skip(skip);
    assert.deepStrictEqual([...adrien.errors, ...hannah.errors], []);
});
