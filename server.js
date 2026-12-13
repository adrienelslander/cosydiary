/**
 * Cosy Diary - Serveur principal
 * Journal numérique pour les couples
 */

require('dotenv').config();
const { promisePool } = require('./config/db'); // fixe aussi le fuseau horaire de l'application
const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { Server } = require('socket.io');
const cookieParser = require('cookie-parser');
const cookie = require('cookie');
const compression = require('compression');
const helmet = require('helmet');

const { migrate } = require('./db/migrate');
const { initSecret, userFromToken, sameOrigin, allowedOrigins } = require('./middleware/auth');
const realtime = require('./lib/realtime');
const push = require('./lib/push');
const reminders = require('./lib/reminders');
const images = require('./lib/images');
const backup = require('./lib/backup');
const release = require('./lib/release');
const trash = require('./lib/trash');
const { protectedUploads } = require('./lib/uploads-access');
const { rateLimit } = require('./lib/ratelimit');
const { notifyMessage, replyInfo } = require('./routes/chat');
const pkg = require('./package.json');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 45000;
const isProduction = process.env.NODE_ENV === 'production';

// Socket.IO : uniquement depuis le site lui-même (pas de CORS ouvert)
const io = new Server(server, {
    pingInterval: 25000,
    pingTimeout: 20000,
    allowRequest: (req, callback) => {
        const origin = req.headers.origin;
        if (!origin) return callback(null, true); // même origine (certains navigateurs n'envoient rien)
        callback(null, allowedOrigins(req).includes(origin));
    }
});
app.set('io', io);
realtime.setIo(io);

// ===========================================
// Middleware
// ===========================================

// Derrière un reverse proxy local (nginx, Caddy...) : vraie IP et protocole (cookies « secure » en HTTPS)
app.set('trust proxy', 'loopback');
app.disable('x-powered-by');

if (isProduction) {
    app.use(helmet({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'"],
                fontSrc: ["'self'", 'data:'],
                workerSrc: ["'self'"],
                scriptSrc: ["'self'"],
                scriptSrcAttr: ["'none'"],
                objectSrc: ["'none'"],
                baseUri: ["'self'"],
                formAction: ["'self'"],
                imgSrc: ["'self'", 'data:', 'blob:'],
                connectSrc: ["'self'", 'wss:'],
                manifestSrc: ["'self'"],
                frameAncestors: ["'none'"]
            }
        },
        crossOriginEmbedderPolicy: false,
        referrerPolicy: { policy: 'same-origin' }
    }));
} else {
    app.use(helmet({
        contentSecurityPolicy: false,
        hsts: false,
        crossOriginOpenerPolicy: false,
        crossOriginEmbedderPolicy: false,
        originAgentCluster: false
    }));
}

app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// ===========================================
// Fichiers et pages
// ===========================================

const PUBLIC_DIR = path.join(__dirname, 'public');

// Photos : réservées aux membres du couple (jamais publiques)
app.use('/uploads', protectedUploads);

// Pages HTML et service worker : version de package.json injectée automatiquement
const PAGE_ALIASES = { '/app': 'index.html', '/login': 'login.html', '/register': 'register.html', '/welcome': 'welcome.html', '/couple': 'couple.html', '/profile': 'profile.html', '/reset': 'reset.html', '/forgot': 'forgot.html' };
// Adresse publique du site (liens absolus des aperçus de partage)
const PUBLIC_ORIGIN = (process.env.PUBLIC_URL || 'https://cosydiary.rexcorp.site').replace(/\/$/, '');
const rendered = new Map();
function renderVersioned(file) {
    if (isProduction && rendered.has(file)) return rendered.get(file);
    const out = fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8')
        .replace(/\?v=\d+\.\d+\.\d+/g, `?v=${pkg.version}`)
        .replace(/const VERSION = '[^']*';/, `const VERSION = '${pkg.version}';`)
        .replace(/%ORIGIN%/g, PUBLIC_ORIGIN);
    rendered.set(file, out);
    return out;
}
app.get(['/sw.js', ...Object.keys(PAGE_ALIASES), '/:page.html'], (req, res, next) => {
    let file = PAGE_ALIASES[req.path] || (req.path === '/sw.js' ? 'sw.js' : null);
    if (!file && /^[\w-]+$/.test(req.params.page || '')) file = `${req.params.page}.html`;
    if (!file || !fs.existsSync(path.join(PUBLIC_DIR, file))) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.type(file.endsWith('.js') ? 'application/javascript' : 'html').send(renderVersioned(file));
});

// Accueil servi directement (sans redirection) : les aperçus de lien lisent ses balises
app.get('/', (req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.type('html').send(renderVersioned('welcome.html')); });

// Bibliothèque de carte (servie par le site lui-même, aucun script externe)
app.use('/vendor/leaflet', express.static(path.join(__dirname, 'node_modules', 'leaflet', 'dist'), { maxAge: '30d' }));

app.use(express.static(PUBLIC_DIR, {
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html') || filePath.endsWith('.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
        } else if (/\.woff2$/.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (/\.(css|js)$/.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=3600');
        } else {
            res.setHeader('Cache-Control', 'public, max-age=86400');
        }
    }
}));


// ===========================================
// API
// ===========================================

// Santé (publique, sans détail)
app.get('/api/health', async (req, res) => {
    try {
        await promisePool.query('SELECT 1');
        res.json({ status: 'ok' });
    } catch (e) {
        res.status(503).json({ status: 'error' });
    }
});

// Version en ligne : l'application la compare à la sienne pour se mettre à jour
app.get('/api/version', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ version: pkg.version });
});

app.use('/api', sameOrigin);
app.use('/api', rateLimit({ windowMs: 60 * 1000, max: 600, key: (req) => req.ip, message: 'Trop de requêtes, ralentissez un peu.' }));

app.use('/api/auth', require('./routes/auth'));
app.use('/api/activities', require('./routes/activities'));
app.use('/api/chat', require('./routes/chat'));
app.use('/api/photos', require('./routes/photos'));
app.use('/api/dates', require('./routes/dates'));
app.use('/api/stats', require('./routes/stats'));
app.use('/api/wishes', require('./routes/wishes'));
app.use('/api/push', require('./routes/push'));
app.use('/api/export', require('./routes/export'));
app.use('/api/trash', require('./routes/trash'));
app.use('/api/system', require('./routes/system'));
app.use('/api/questions', require('./routes/questions'));
app.use('/api/films', require('./routes/films'));
app.use('/api/reactions', require('./routes/reactions'));

// Fonds de carte (servis et mis en cache par le serveur : voir lib/tiles.js)
{
    const tiles = require('./lib/tiles');
    const { authenticateToken } = require('./middleware/auth');
    const tileLimiter = rateLimit({ windowMs: 60 * 1000, max: 900, message: 'Doucement avec la carte.' });
    app.get('/api/tiles/info', authenticateToken, (req, res) => res.json({ attribution: tiles.ATTRIBUTION }));
    app.get('/api/tiles/:z/:x/:y', authenticateToken, tileLimiter, async (req, res) => {
        const t = tiles.parse(req.params.z, req.params.x, req.params.y);
        if (!t) return res.status(400).end();
        try {
            const buf = await tiles.getTile(t);
            res.setHeader('Content-Type', tiles.typeOf(buf) || 'image/png');
            res.setHeader('Cache-Control', 'private, max-age=604800');
            res.send(buf);
        } catch (e) {
            console.warn('Carte :', e.message);
            res.status(502).end();
        }
    });
}

app.use('/api', (req, res) => res.status(404).json({ error: 'Route introuvable.' }));

// Page 404
app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/socket.io')) return next();
    res.status(404).type('html').send(renderVersioned('404.html'));
});

// Gestionnaire d'erreurs global
app.use((err, req, res, next) => {
    if (err.status === 404 || err.statusCode === 404) return res.status(404).send('Introuvable');
    if (err.type === 'entity.parse.failed' || err instanceof URIError) return res.status(400).json({ error: 'Requête invalide.' });
    console.error('Erreur non gérée:', err);
    res.status(err.status || 500).json({ error: 'Erreur serveur.' });
});

// ===========================================
// Socket.IO - temps réel (authentifié dès la connexion, via le cookie de session)
// ===========================================

const { room, isOnline } = realtime;
const messageLimiter = rateLimit({ windowMs: 60 * 1000, max: 60 });

function applyUser(socket, user) {
    socket.userId = user.id;
    socket.username = user.username;
    socket.partnerId = user.partnerId;
    socket.coupleId = user.coupleId;
    socket.tokenVersion = user.tokenVersion;
}

io.use(async (socket, next) => {
    try {
        const cookies = cookie.parse(socket.handshake.headers.cookie || '');
        const token = cookies.token || socket.handshake.auth?.token;
        const user = await userFromToken(token);
        if (!user) return next(new Error('unauthorized'));
        socket.token = token;
        applyUser(socket, user);
        next();
    } catch (e) {
        next(new Error('unauthorized'));
    }
});

/** Relit l'utilisateur ; déconnecte la socket si la session a été révoquée */
async function refreshSocketUser(socket) {
    const user = await userFromToken(socket.token);
    if (!user) {
        socket.emit('session-revoked', {});
        socket.disconnect(true);
        return null;
    }
    applyUser(socket, user);
    return user;
}

function announce(socket) {
    const wasOnline = isOnline(socket.userId);
    socket.visible = true;
    socket.join(room(socket.userId));
    socket.emit('authenticated', {
        success: true,
        userId: socket.userId,
        partnerId: socket.partnerId,
        coupleId: socket.coupleId,
        isPartnerOnline: socket.partnerId ? isOnline(socket.partnerId) : false
    });
    if (socket.partnerId && !wasOnline) {
        io.to(room(socket.partnerId)).emit('partner-online', { partnerId: socket.userId, partnerName: socket.username });
    }
}

io.on('connection', (socket) => {
    announce(socket);

    // Compatibilité : anciens clients qui s'authentifient par message
    socket.on('authenticate', () => socket.emit('authenticated', {
        success: true, userId: socket.userId, partnerId: socket.partnerId, coupleId: socket.coupleId,
        isPartnerOnline: socket.partnerId ? isOnline(socket.partnerId) : false
    }));

    // L'application est-elle affichée à l'écran sur cet appareil ? (sinon → notification push)
    socket.on('visibility', (visible) => { socket.visible = visible !== false; });

    socket.on('send-message', async (data, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
            if (!(await refreshSocketUser(socket))) return reply({ ok: false });
            if (!messageLimiter.check(socket.userId)) {
                socket.emit('message-error', { error: 'Doucement : trop de messages d\'un coup.' });
                return reply({ ok: false });
            }
            if (!socket.partnerId || !socket.coupleId) {
                socket.emit('message-error', { error: 'Pas de partenaire lié' });
                return reply({ ok: false });
            }
            const content = String(data?.content || '').trim().substring(0, 5000);
            if (!content) return reply({ ok: false });

            const replyTo = await replyInfo(data?.replyTo, socket.coupleId);
            const [result] = await promisePool.query(
                'INSERT INTO messages (sender_id, receiver_id, content, couple_id, reply_to) VALUES (?, ?, ?, ?, ?)',
                [socket.userId, socket.partnerId, content, socket.coupleId, replyTo.reply_to]
            );
            const message = {
                id: result.insertId,
                sender_id: socket.userId,
                receiver_id: socket.partnerId,
                couple_id: socket.coupleId,
                content,
                is_read: false,
                created_at: new Date(),
                sender_name: socket.username,
                client_id: typeof data?.clientId === 'string' ? data.clientId.slice(0, 40) : null,
                reactions: [],
                ...replyTo
            };
            io.to(room(socket.partnerId)).emit('new-message', message);
            io.to(room(socket.userId)).emit('message-sent', message);
            notifyMessage(message);
            reply({ ok: true, message });
        } catch (error) {
            console.error('Erreur envoi message:', error);
            socket.emit('message-error', { error: 'Erreur lors de l\'envoi' });
            reply({ ok: false });
        }
    });

    socket.on('typing', () => {
        if (socket.partnerId) io.to(room(socket.partnerId)).emit('partner-typing', { partnerId: socket.userId });
    });
    socket.on('stop-typing', () => {
        if (socket.partnerId) io.to(room(socket.partnerId)).emit('partner-stop-typing', { partnerId: socket.userId });
    });

    socket.on('disconnect', () => {
        if (socket.partnerId && !isOnline(socket.userId)) {
            io.to(room(socket.partnerId)).emit('partner-offline', { partnerId: socket.userId });
        }
    });
});

// ===========================================
// Démarrage
// ===========================================

/**
 * Données sur un disque à part (STORAGE_CHECK=true, posé par scripts/move-data.sh) : si le disque
 * n'est pas monté, le dossier est vide → on refuse de démarrer plutôt que d'écrire les nouvelles
 * photos sur le mauvais disque (et d'afficher un album vide).
 */
function checkStorage() {
    if (process.env.STORAGE_CHECK !== 'true') return;
    const marker = path.join(images.UPLOAD_DIR, '.cosydiary-storage');
    if (!fs.existsSync(marker)) {
        console.error(`❌ Dossier des photos introuvable ou disque non monté : ${images.UPLOAD_DIR} (fichier .cosydiary-storage absent).`);
        console.error('   Démarrage annulé pour ne rien écrire sur le mauvais disque. Vérifiez le montage du disque, puis : pm2 restart cosydiary');
        process.exit(1);
    }
}

async function start() {
    checkStorage();
    try {
        console.log('🛠  Vérification de la base de données...');
        const changes = await migrate();
        console.log(changes.length ? `✅ Migration : ${changes.length} modification(s)` : '✅ Base de données à jour');
        const source = await initSecret();
        if (source !== 'env') console.log(`🔐 Secret de session : ${source === 'db' ? 'conservé en base' : 'nouveau, généré automatiquement'}`);
    } catch (error) {
        console.error('❌ Impossible de préparer la base de données :', error.message);
        process.exit(1);
    }

    if (isProduction && !process.env.PUBLIC_URL) {
        console.warn('⚠️  PUBLIC_URL n\'est pas défini : les e-mails de mot de passe oublié sont désactivés (adresse du site requise).');
    }
    const twofa = require('./lib/twofactor');
    if (isProduction && !twofa.enabled()) {
        console.warn('⚠️  Envoi d\'e-mails non configuré (SMTP_HOST) : vérification de l\'email et double authentification désactivées.');
    }
    setInterval(() => twofa.purge().catch(e => console.warn('2FA :', e.message)), 6 * 3600 * 1000).unref();
    await push.init();
    reminders.start();
    backup.start();
    release.start();

    // Tâches de fond : localisation GPS retirée des anciennes photos, miniatures, purge de la corbeille
    setTimeout(async () => {
        await images.stripExistingLocations().catch(e => console.warn('GPS :', e.message));
        await images.backfillThumbs().catch(e => console.warn('Miniatures :', e.message));
        await trash.purgeExpired().catch(e => console.warn('Corbeille :', e.message));
        await require('./lib/quota').backfillVoiceSizes(images.UPLOAD_DIR).catch(e => console.warn('Quota :', e.message));
    }, 5000).unref();
    setInterval(() => trash.purgeExpired().catch(e => console.warn('Corbeille :', e.message)), 6 * 3600 * 1000).unref();

    server.listen(PORT, () => {
        console.log(`\n🚀 Cosy Diary v${pkg.version}`);
        console.log(`   Local: http://localhost:${PORT}`);
        console.log(`   Fuseau: ${process.env.TZ}`);
        console.log(`   Mode:  ${isProduction ? 'Production' : 'Développement'}\n`);
    });
}

function shutdown() {
    io.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

start();
