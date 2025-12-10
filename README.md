# Cosy Diary 💕

Journal numérique luxueux pour les couples - Partagez vos moments, chattez en temps réel et créez des souvenirs ensemble.

## ✨ Fonctionnalités

### 🔐 Authentification sécurisée
- Inscription et connexion avec email/mot de passe
- Mots de passe hashés avec bcrypt (12 rounds)
- Tokens JWT avec expiration configurable
- Sessions sécurisées avec cookies httpOnly

### 💬 Chat en temps réel
- Messagerie instantanée entre partenaires via Socket.IO
- Indicateur de frappe en temps réel
- Statut en ligne/hors ligne
- Historique des conversations
- Notifications de nouveaux messages

### 📅 Journal d'activités
- Ajout, modification et suppression d'activités
- Recherche et filtrage
- Statistiques et progression annuelle
- Partage entre partenaires liés

### 💑 Système de couple
- Code unique pour lier deux partenaires
- Partage automatique des activités
- Statistiques de couple

### 🎨 Design luxueux
- Interface sobre et professionnelle
- Palette sombre avec accents dorés
- Typographie raffinée (Playfair Display + Inter)
- Animations subtiles
- Responsive design

## 🚀 Installation

### Prérequis
- Node.js 18+
- MariaDB/MySQL 10.5+

### 1. Cloner et installer

```bash
git clone <repository>
cd cosydiary
npm install
```

### 2. Configurer l'environnement

Copier `.env.example` vers `.env` et configurer :

```env
# Base de données
DB_HOST=localhost
DB_USER=cosyuser
DB_PASSWORD=your_password
DB_NAME=CosyDiary

# JWT
JWT_SECRET=your_very_secure_secret_key
JWT_EXPIRES_IN=7d

# Serveur
PORT=45000
NODE_ENV=development
```

### 3. Créer la base de données

```sql
CREATE DATABASE CosyDiary CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'cosyuser'@'localhost' IDENTIFIED BY 'your_password';
GRANT ALL PRIVILEGES ON CosyDiary.* TO 'cosyuser'@'localhost';
FLUSH PRIVILEGES;
```

Puis exécuter le schéma :

```bash
mysql -u cosyuser -p CosyDiary < schema.sql
```

### 4. Démarrer le serveur

```bash
# Développement
npm run dev

# Production
npm start
```

Le serveur démarre sur `http://localhost:45000`

## 📁 Structure du projet

```
cosydiary/
├── config/
│   └── db.js              # Configuration MariaDB
├── middleware/
│   └── auth.js            # Middleware JWT
├── public/
│   ├── css/
│   │   └── main.css       # Styles principaux
│   ├── js/
│   │   └── app.js         # Application frontend
│   ├── index.html         # Dashboard principal
│   ├── login.html         # Page de connexion
│   ├── register.html      # Page d'inscription
│   └── welcome.html       # Page d'accueil
├── routes/
│   ├── activities.js      # API activités
│   ├── auth.js            # API authentification
│   └── chat.js            # API chat
├── .env                   # Configuration (non versionné)
├── .env.example           # Exemple de configuration
├── package.json
├── schema.sql             # Schéma de base de données
├── server.js              # Point d'entrée
└── README.md
```

## 🔌 API Endpoints

### Authentification
- `POST /api/auth/register` - Inscription
- `POST /api/auth/login` - Connexion
- `GET /api/auth/me` - Profil utilisateur
- `POST /api/auth/link-partner` - Lier un partenaire
- `POST /api/auth/logout` - Déconnexion

### Activités
- `GET /api/activities` - Liste des activités
- `GET /api/activities/count` - Nombre d'activités
- `POST /api/activities` - Créer une activité
- `PUT /api/activities/:id` - Modifier une activité
- `DELETE /api/activities/:id` - Supprimer une activité

### Chat
- `GET /api/chat/messages` - Historique des messages
- `POST /api/chat/messages` - Envoyer un message
- `GET /api/chat/unread` - Messages non lus

### Socket.IO Events
- `authenticate` - Authentifier la connexion
- `send-message` - Envoyer un message
- `typing` / `stop-typing` - Indicateurs de frappe
- `new-message` - Réception de message
- `partner-online` / `partner-offline` - Statut partenaire

## 🛡️ Sécurité

- Mots de passe hashés avec bcrypt
- Tokens JWT signés et expirables
- Protection CSRF via cookies SameSite
- Headers de sécurité avec Helmet
- Validation des entrées utilisateur

## 📝 License

ISC © Adrien et Justine

