/**
 * Cosy Diary - Serveur principal
 * Journal numérique pour les couples
 */

require('dotenv').config();
const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const cookieParser = require('cookie-parser');
const compression = require('compression');
const helmet = require('helmet');
const cors = require('cors');
const jwt = require('jsonwebtoken');

const { promisePool } = require('./config/db');
const { migrate } = require('./db/migrate');
const { JWT_SECRET, loadUser } = require('./middleware/auth');
const realtime = require('./lib/realtime');
const push = require('./lib/push');
const reminders = require('./lib/reminders');
const images = require('./lib/images');
const { notifyMessage } = require('./routes/chat');
const pkg = require('./package.json');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: { origin: true, credentials: true },
    pingInterval: 25000,
    pingTimeout: 20000
});
app.set('io', io);
realtime.setIo(io);

const PORT = process.env.PORT || 45000;
const isProduction = process.env.NODE_ENV === 'production';

if (isProduction && (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'votre_secret_jwt_tres_securise')) {
    console.warn('⚠️  JWT_SECRET n\'est pas défini dans .env : utilisez une valeur longue et secrète !');
}

// ===========================================
// Middleware
// ===========================================

// Derrière un reverse proxy local (nginx, Caddy...) : récupérer la vraie IP / le protocole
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
                scriptSrc: ["'self'", "'unsafe-inline'"],
                scriptSrcAttr: ["'unsafe-inline'"],
                imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
                connectSrc: ["'self'", 'ws:', 'wss:'],
                manifestSrc: ["'self'"]
            }
        },
        crossOriginEmbedderPolicy: false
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
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// ===========================================
// Fichiers statiques et pages
// ===========================================

const PUBLIC_DIR = path.join(__dirname, 'public');

// Photos : noms uniques → cache long
app.use('/uploads', express.static(path.join(PUBLIC_DIR, 'uploads'), {
    maxAge: '365d',
    immutable: true,
    fallthrough: false
}));

// Pages HTML et service worker : la version de package.json est injectée automatiquement
// (?v=… des fichiers CSS/JS et VERSION du service worker) → chaque déploiement invalide
// proprement les caches des navigateurs et de l'application installée.
const PAGE_ALIASES = { '/app': 'index.html', '/login': 'login.html', '/register': 'register.html', '/welcome': 'welcome.html', '/couple': 'couple.html', '/profile': 'profile.html' };
const rendered = new Map();
function renderVersioned(file) {
    if (isProduction && rendered.has(file)) return rendered.get(file);
    const raw = require('fs').readFileSync(path.join(PUBLIC_DIR, file), 'utf8');
    const out = raw
        .replace(/\?v=\d+\.\d+\.\d+/g, `?v=${pkg.version}`)
        .replace(/const VERSION = '[^']*';/, `const VERSION = '${pkg.version}';`);
    rendered.set(file, out);
    return out;
}
app.get(['/sw.js', '/app', '/login', '/register', '/welcome', '/couple', '/profile', '/:page.html'], (req, res, next) => {
    let file = PAGE_ALIASES[req.path] || (req.path === '/sw.js' ? 'sw.js' : null);
    if (!file && /^[\w-]+$/.test(req.params.page || '')) file = `${req.params.page}.html`;
    if (!file || !require('fs').existsSync(path.join(PUBLIC_DIR, file))) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.type(file.endsWith('.js') ? 'application/javascript' : 'html').send(renderVersioned(file));
});

app.use(express.static(PUBLIC_DIR, {
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html') || filePath.endsWith('sw.js') || filePath.endsWith('.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
        } else if (/\.woff2$/.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (/\.(css|js)$/.test(filePath)) {
            // Les liens utilisent ?v=<version> : cache court, rafraîchi à chaque déploiement
            res.setHeader('Cache-Control', 'public, max-age=3600');
        } else {
            res.setHeader('Cache-Control', 'public, max-age=86400');
        }
    }
}));

app.get('/', (req, res) => res.redirect('/welcome.html'));

// ===========================================
// API
// ===========================================

app.get('/api/health', async (req, res) => {
    try {
        await promisePool.query('SELECT 1');
        res.json({ status: 'ok', version: pkg.version });
    } catch (e) {
        res.status(503).json({ status: 'error', error: 'Base de données injoignable' });
    }
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/activities', require('./routes/activities'));
app.use('/api/chat', require('./routes/chat'));
app.use('/api/photos', require('./routes/photos'));
app.use('/api/dates', require('./routes/dates'));
app.use('/api/stats', require('./routes/stats'));
app.use('/api/wishes', require('./routes/wishes'));
app.use('/api/push', require('./routes/push'));
app.use('/api/export', require('./routes/export'));

app.use('/api', (req, res) => res.status(404).json({ error: 'Route introuvable.' }));

// Page 404 pour le reste
app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/socket.io')) return next();
    res.status(404).type('html').send(renderVersioned('404.html'));
});

// Gestionnaire d'erreurs global
app.use((err, req, res, next) => {
    if (err.status === 404 || err.statusCode === 404) {
        return res.status(404).send('Introuvable');
    }
    if (err.type === 'entity.parse.failed') {
        return res.status(400).json({ error: 'Requête invalide.' });
    }
    console.error('Erreur non gérée:', err);
    res.status(err.status || 500).json({ error: 'Erreur serveur.' });
});

// ===========================================
// Socket.IO - temps réel
// Un "room" par utilisateur : fonctionne avec plusieurs appareils / onglets à la fois
// ===========================================

const { room, isOnline } = realtime;

async function refreshSocketUser(socket) {
    const user = await loadUser(socket.userId);
    if (!user) return null;
    socket.username = user.username;
    socket.partnerId = user.partnerId;
    socket.coupleId = user.coupleId;
    return user;
}

io.on('connection', (socket) => {
    socket.on('authenticate', async (token) => {
        try {
            const decoded = jwt.verify(token, JWT_SECRET);
            socket.userId = decoded.id;
            const user = await refreshSocketUser(socket);
            if (!user) throw new Error('Utilisateur introuvable');

            const wasOnline = isOnline(user.id);
            socket.visible = true;
            socket.join(room(user.id));

            const partnerOnline = user.partnerId ? isOnline(user.partnerId) : false;
            socket.emit('authenticated', {
                success: true,
                userId: user.id,
                partnerId: user.partnerId,
                coupleId: user.coupleId,
                isPartnerOnline: partnerOnline
            });

            if (user.partnerId && !wasOnline) {
                io.to(room(user.partnerId)).emit('partner-online', { partnerId: user.id, partnerName: user.username });
            }
        } catch (error) {
            socket.emit('authenticated', { success: false, error: 'Token invalide' });
        }
    });

    // L'application est-elle affichée à l'écran sur cet appareil ? (sinon → notification push)
    socket.on('visibility', (visible) => { socket.visible = visible !== false; });

    socket.on('send-message', async (data, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
            if (!socket.userId) {
                socket.emit('message-error', { error: 'Non authentifié' });
                return reply({ ok: false });
            }
            // Toujours relire la base : le couple a pu changer depuis la connexion
            await refreshSocketUser(socket);
            if (!socket.partnerId || !socket.coupleId) {
                socket.emit('message-error', { error: 'Pas de partenaire lié' });
                return reply({ ok: false });
            }

            const content = String(data?.content || '').trim().substring(0, 5000);
            if (!content) return reply({ ok: false });

            const [result] = await promisePool.query(
                'INSERT INTO messages (sender_id, receiver_id, content, couple_id) VALUES (?, ?, ?, ?)',
                [socket.userId, socket.partnerId, content, socket.coupleId]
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
                client_id: data?.clientId || null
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
        if (socket.userId && socket.partnerId && !isOnline(socket.userId)) {
            io.to(room(socket.partnerId)).emit('partner-offline', { partnerId: socket.userId });
        }
    });
});

// ===========================================
// Démarrage
// ===========================================

async function start() {
    try {
        console.log('🛠  Vérification de la base de données...');
        const changes = await migrate();
        console.log(changes.length ? `✅ Migration : ${changes.length} modification(s)` : '✅ Base de données à jour');
    } catch (error) {
        console.error('❌ Impossible de préparer la base de données :', error.message);
        process.exit(1);
    }

    await push.init();
    reminders.start();
    // Miniatures des photos existantes, en arrière-plan
    setTimeout(() => images.backfillThumbs().catch(e => console.warn('Miniatures :', e.message)), 5000).unref();

    server.listen(PORT, () => {
        console.log(`\n🚀 Cosy Diary v${pkg.version}`);
        console.log(`   Local: http://localhost:${PORT}`);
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
