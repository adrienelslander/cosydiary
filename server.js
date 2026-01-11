/**
 * Cosy Diary - Serveur principal
 * Journal numérique luxueux pour les couples
 */

require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const cors = require('cors');
const path = require('path');
const jwt = require('jsonwebtoken');

// Configuration
const { pool, promisePool } = require('./config/db');
const authRoutes = require('./routes/auth');
const activitiesRoutes = require('./routes/activities');
const chatRoutes = require('./routes/chat');
const photosRoutes = require('./routes/photos');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

const PORT = process.env.PORT || 45000;
const JWT_SECRET = process.env.JWT_SECRET || 'votre_secret_jwt_tres_securise';
const isProduction = process.env.NODE_ENV === 'production';

// ===========================================
// Middleware
// ===========================================

// Sécurité avec Helmet
if (isProduction) {
    app.use(helmet({
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://cdn.jsdelivr.net"],
                fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
                scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net", "https://cdn.socket.io"],
                imgSrc: ["'self'", "data:", "https:", "http:"],
                connectSrc: ["'self'", "ws:", "wss:", "http:", "https:"]
            }
        }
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

app.use(cors());
app.use(express.json());
app.use(cookieParser());

// ===========================================
// Routes statiques et pages
// ===========================================

// Fichiers statiques (public/)
app.use(express.static(path.join(__dirname, 'public')));

// Route racine - page d'accueil
app.get('/', (req, res) => {
    res.redirect('/welcome.html');
});

// Routes des pages (aliases sans .html)
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
app.get('/register', (req, res) => res.sendFile(path.join(__dirname, 'public', 'register.html')));
app.get('/welcome', (req, res) => res.sendFile(path.join(__dirname, 'public', 'welcome.html')));
app.get('/couple', (req, res) => res.sendFile(path.join(__dirname, 'public', 'couple.html')));
app.get('/profile', (req, res) => res.sendFile(path.join(__dirname, 'public', 'profile.html')));
app.get('/app', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/debug', (req, res) => res.sendFile(path.join(__dirname, 'public', 'debug.html')));

// ===========================================
// Routes API
// ===========================================

app.use('/api/auth', authRoutes);
app.use('/api/activities', activitiesRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/photos', photosRoutes);

// ===========================================
// Socket.IO - Chat en temps réel
// ===========================================

const connectedUsers = new Map();

io.on('connection', (socket) => {
    console.log('🔌 Nouvelle connexion Socket.IO:', socket.id);

    // Authentification
    socket.on('authenticate', async (token) => {
        try {
            const decoded = jwt.verify(token, JWT_SECRET);
            socket.userId = decoded.id;
            socket.username = decoded.username;

            // Récupérer le partnerId et coupleId depuis la BDD (au cas où le token est ancien)
            let partnerId = decoded.partnerId;
            let coupleId = decoded.coupleId;

            if (!partnerId || !coupleId) {
                const [users] = await promisePool.query(
                    'SELECT partner_id, couple_id FROM users WHERE id = ?',
                    [decoded.id]
                );
                if (users.length > 0) {
                    partnerId = users[0].partner_id || partnerId;
                    coupleId = users[0].couple_id || coupleId;
                }
            }

            socket.partnerId = partnerId;
            socket.coupleId = coupleId;

            connectedUsers.set(decoded.id, socket.id);

            // Vérifier si le partenaire est déjà en ligne
            const isPartnerOnline = partnerId && connectedUsers.has(partnerId);

            socket.emit('authenticated', {
                success: true,
                userId: decoded.id,
                partnerId,
                coupleId,
                isPartnerOnline  // Informer l'utilisateur si son partenaire est déjà connecté
            });

            // Si le partenaire est déjà en ligne, notifier l'utilisateur actuel
            if (isPartnerOnline) {
                // Récupérer le nom du partenaire
                const [partnerData] = await promisePool.query(
                    'SELECT username FROM users WHERE id = ?',
                    [partnerId]
                );
                const partnerName = partnerData.length > 0 ? partnerData[0].username : 'Partenaire';

                socket.emit('partner-online', {
                    partnerId: partnerId,
                    partnerName: partnerName
                });
            }

            // Notifier le partenaire que cet utilisateur est maintenant en ligne
            if (partnerId && connectedUsers.has(partnerId)) {
                io.to(connectedUsers.get(partnerId)).emit('partner-online', {
                    partnerId: decoded.id,
                    partnerName: decoded.username
                });
            }

            console.log(`✅ Utilisateur authentifié: ${decoded.username} (ID: ${decoded.id}, Couple: ${coupleId || 'aucun'}, Partner: ${partnerId || 'aucun'}, Partner online: ${isPartnerOnline})`);
        } catch (error) {
            console.error('❌ Erreur auth socket:', error.message);
            socket.emit('authenticated', { success: false, error: 'Token invalide' });
        }
    });

    // Envoi de message
    socket.on('send-message', async (data) => {
        try {
            if (!socket.userId || !socket.partnerId || !socket.coupleId) {
                socket.emit('message-error', { error: 'Non authentifié ou pas de partenaire' });
                return;
            }

            const { content } = data;
            if (!content || content.trim() === '') return;

            const [result] = await promisePool.query(
                'INSERT INTO messages (sender_id, receiver_id, content, couple_id) VALUES (?, ?, ?, ?)',
                [socket.userId, socket.partnerId, content.trim(), socket.coupleId]
            );

            const message = {
                id: result.insertId,
                sender_id: socket.userId,
                receiver_id: socket.partnerId,
                couple_id: socket.coupleId,
                content: content.trim(),
                is_read: false,
                created_at: new Date(),
                sender_name: socket.username
            };

            // Envoyer au destinataire
            if (connectedUsers.has(socket.partnerId)) {
                io.to(connectedUsers.get(socket.partnerId)).emit('new-message', message);
            }

            socket.emit('message-sent', message);
        } catch (error) {
            console.error('Erreur envoi message:', error);
            socket.emit('message-error', { error: 'Erreur lors de l\'envoi' });
        }
    });

    // Indicateurs de frappe
    socket.on('typing', () => {
        if (socket.partnerId && connectedUsers.has(socket.partnerId)) {
            io.to(connectedUsers.get(socket.partnerId)).emit('partner-typing', { partnerId: socket.userId });
        }
    });

    socket.on('stop-typing', () => {
        if (socket.partnerId && connectedUsers.has(socket.partnerId)) {
            io.to(connectedUsers.get(socket.partnerId)).emit('partner-stop-typing', { partnerId: socket.userId });
        }
    });

    // Déconnexion
    socket.on('disconnect', () => {
        if (socket.userId) {
            connectedUsers.delete(socket.userId);

            if (socket.partnerId && connectedUsers.has(socket.partnerId)) {
                io.to(connectedUsers.get(socket.partnerId)).emit('partner-offline', { partnerId: socket.userId });
            }

            console.log(`👋 Déconnecté: ${socket.username || socket.userId}`);
        }
    });
});

// ===========================================
// Démarrage du serveur
// ===========================================

server.listen(PORT, () => {
    console.log(`\n🚀 Cosy Diary Server`);
    console.log(`   Local:   http://localhost:${PORT}`);
    console.log(`   Réseau:  http://82.64.252.221:${PORT}`);
    console.log(`   Mode:    ${isProduction ? 'Production' : 'Développement'}\n`);
});

