require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const cors = require('cors');
const path = require('path');
const jwt = require('jsonwebtoken');

const { pool, promisePool } = require('./config/db');
const authRoutes = require('./routes/auth');
const activitiesRoutes = require('./routes/activities');
const chatRoutes = require('./routes/chat');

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

// Middleware de sécurité - Configuration adaptée pour HTTP/IP externe
const isProduction = process.env.NODE_ENV === 'production';

// En développement, on désactive les politiques de sécurité strictes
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
    // En développement : configuration minimale sans HTTPS forcé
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

// Route racine - redirige vers la page d'accueil/bienvenue
app.get('/', (req, res) => {
    res.redirect('/welcome.html');
});

// Fichiers statiques
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.static(__dirname));

// Routes des pages HTML (sans extension)
app.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

app.get('/register', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'register.html'));
});

app.get('/welcome', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'welcome.html'));
});

app.get('/app', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Routes API
app.use('/api/auth', authRoutes);
app.use('/api/activities', activitiesRoutes);
app.use('/api/chat', chatRoutes);

// Anciennes routes pour compatibilité (sans protection pour le moment)
app.get("/activities", (req, res) => {
    const { title } = req.query;
    let query = 'SELECT * FROM activities';
    const queryParams = [];
    if (title) {
        query += ' WHERE LOWER(activite) LIKE ?';
        queryParams.push(`%${title.toLowerCase()}%`);
    }
    query += ' ORDER BY date DESC';
    pool.query(query, queryParams, (err, results) => {
        if (err) {
            console.error('Error fetching activities:', err);
            res.status(500).send('Error fetching activities');
            return;
        }
        res.json(results);
    });
});

app.get("/activities/count", (req, res) => {
    const query = 'SELECT COUNT(*) AS count FROM activities';
    pool.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching activity count:', err);
            res.status(500).send('Error fetching activity count');
            return;
        }
        res.json(results[0]);
    });
});

app.post("/activities", (req, res) => {
    const newActivity = req.body;
    const query = 'INSERT INTO activities (activite, ressenti, date, heure, lieu) VALUES (?, ?, ?, ?, ?)';
    pool.query(query, [newActivity.activite, newActivity.ressenti, newActivity.date, newActivity.heure, newActivity.lieu], (err, result) => {
        if (err) {
            console.error('Error adding activity:', err);
            res.status(500).send('Error adding activity');
            return;
        }
        newActivity.id = result.insertId;
        res.status(201).json(newActivity);
    });
});

app.put("/activities/:id", (req, res) => {
    const { id } = req.params;
    const updatedActivity = req.body;
    const query = 'UPDATE activities SET activite = ?, ressenti = ?, date = ?, heure = ?, lieu = ? WHERE id = ?';
    pool.query(query, [updatedActivity.activite, updatedActivity.ressenti, updatedActivity.date, updatedActivity.heure, updatedActivity.lieu, id], (err) => {
        if (err) {
            console.error('Error updating activity:', err);
            res.status(500).send('Error updating activity');
            return;
        }
        res.json(updatedActivity);
    });
});

app.delete("/activities/:id", (req, res) => {
    const { id } = req.params;
    const query = 'DELETE FROM activities WHERE id = ?';
    pool.query(query, [id], (err) => {
        if (err) {
            console.error('Error deleting activity:', err);
            res.status(500).send('Error deleting activity');
            return;
        }
        res.status(204).send();
    });
});

// Gestion des utilisateurs connectés pour Socket.IO
const connectedUsers = new Map();

// Socket.IO pour le chat en temps réel
io.on('connection', (socket) => {
    console.log('🔌 Nouvelle connexion Socket.IO:', socket.id);

    // Authentification du socket
    socket.on('authenticate', async (token) => {
        try {
            const decoded = jwt.verify(token, JWT_SECRET);
            socket.userId = decoded.id;
            socket.partnerId = decoded.partnerId;
            socket.username = decoded.username;

            // Stocker l'utilisateur connecté
            connectedUsers.set(decoded.id, socket.id);

            socket.emit('authenticated', { success: true, userId: decoded.id });

            // Notifier le partenaire si connecté
            if (decoded.partnerId && connectedUsers.has(decoded.partnerId)) {
                io.to(connectedUsers.get(decoded.partnerId)).emit('partner-online', {
                    partnerId: decoded.id,
                    partnerName: decoded.username
                });
            }

            console.log(`✅ Utilisateur authentifié: ${decoded.username} (ID: ${decoded.id})`);

        } catch (error) {
            socket.emit('authenticated', { success: false, error: 'Token invalide' });
        }
    });

    // Envoi d'un message
    socket.on('send-message', async (data) => {
        try {
            if (!socket.userId || !socket.partnerId) {
                socket.emit('message-error', { error: 'Non authentifié ou pas de partenaire' });
                return;
            }

            const { content } = data;

            if (!content || content.trim() === '') {
                return;
            }

            // Sauvegarder en base de données
            const [result] = await promisePool.query(
                'INSERT INTO messages (sender_id, receiver_id, content) VALUES (?, ?, ?)',
                [socket.userId, socket.partnerId, content.trim()]
            );

            const message = {
                id: result.insertId,
                sender_id: socket.userId,
                receiver_id: socket.partnerId,
                content: content.trim(),
                is_read: false,
                created_at: new Date(),
                sender_name: socket.username
            };

            // Envoyer au destinataire si connecté
            if (connectedUsers.has(socket.partnerId)) {
                io.to(connectedUsers.get(socket.partnerId)).emit('new-message', message);
            }

            // Confirmer l'envoi à l'expéditeur
            socket.emit('message-sent', message);

        } catch (error) {
            console.error('Erreur lors de l\'envoi du message:', error);
            socket.emit('message-error', { error: 'Erreur lors de l\'envoi du message' });
        }
    });

    // Indicateur de frappe
    socket.on('typing', () => {
        if (socket.partnerId && connectedUsers.has(socket.partnerId)) {
            io.to(connectedUsers.get(socket.partnerId)).emit('partner-typing', {
                partnerId: socket.userId
            });
        }
    });

    socket.on('stop-typing', () => {
        if (socket.partnerId && connectedUsers.has(socket.partnerId)) {
            io.to(connectedUsers.get(socket.partnerId)).emit('partner-stop-typing', {
                partnerId: socket.userId
            });
        }
    });

    // Déconnexion
    socket.on('disconnect', () => {
        if (socket.userId) {
            connectedUsers.delete(socket.userId);

            // Notifier le partenaire
            if (socket.partnerId && connectedUsers.has(socket.partnerId)) {
                io.to(connectedUsers.get(socket.partnerId)).emit('partner-offline', {
                    partnerId: socket.userId
                });
            }

            console.log(`👋 Utilisateur déconnecté: ${socket.username || socket.userId}`);
        }
    });
});

// Page d'accueil (landing page)
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'welcome.html'));
});

// Application principale (dashboard)
app.get('/app', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Page de connexion
app.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

// Page d'inscription
app.get('/register', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'register.html'));
});

// Démarrage du serveur
server.listen(PORT, () => {
    console.log(`\n🚀 Cosy Diary Server démarré sur http://localhost:${PORT}`);
    console.log(`📱 Accès réseau: http://82.65.26.40:${PORT}\n`);
});