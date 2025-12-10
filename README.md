# Cosy Diary 💕

Journal numérique luxueux pour les couples - Partagez vos moments, chattez en temps réel et créez des souvenirs ensemble.

## ✨ Fonctionnalités

### 🔐 Authentification sécurisée
- Inscription et connexion avec email/mot de passe
- Mots de passe hashés avec bcrypt (12 rounds)
- Tokens JWT avec expiration configurable
- Sessions sécurisées avec cookies httpOnly

### 💬 Chat en temps réel
- Messagerie instantanée entre partenaires
- Indicateur de frappe
- Statut en ligne/hors ligne
- Historique des conversations
- Notifications de nouveaux messages

### 📅 Journal d'activités
- Ajout, modification et suppression d'activités
- Recherche et filtrage
- Statistiques et progression
- Partage entre partenaires

### 🎨 Design luxueux
- Interface sobre et professionnelle
- Palette de couleurs élégante (tons sombres avec accents dorés)
- Typographie raffinée (Playfair Display + Inter)
- Animations subtiles et micro-interactions
- Entièrement responsive

## 🚀 Installation

### Prérequis
- Node.js 18+
- MariaDB/MySQL 10.5+

### 1. Cloner et installer les dépendances

```bash
git clone <repository>
cd cosydiary
npm install
```

### 2. Configurer la base de données

Créez la base de données et les tables :

```sql
CREATE DATABASE IF NOT EXISTS CosyDiary;
USE CosyDiary;

-- Exécuter le contenu de schema.sql
```

Ou importez directement :
```bash
mysql -u root -p CosyDiary < schema.sql
```

### 3. Configurer l'environnement

Modifiez le fichier `.env` avec vos informations :

```env
# Base de données
DB_HOST=localhost
DB_USER=votre_utilisateur
DB_PASSWORD=votre_mot_de_passe
DB_NAME=CosyDiary

# JWT - CHANGEZ CE SECRET EN PRODUCTION !
JWT_SECRET=votre_secret_jwt_ultra_securise_minimum_32_caracteres
JWT_EXPIRES_IN=7d

# Serveur
PORT=45000
NODE_ENV=development
```

### 4. Lancer le serveur

```bash
# Mode développement (avec nodemon)
npm run dev

# Mode production
npm start
```

L'application sera accessible sur `http://localhost:45000`

## 📁 Structure du projet

```
cosydiary/
├── config/
│   └── db.js           # Configuration de la base de données
├── middleware/
│   └── auth.js         # Middleware d'authentification JWT
├── routes/
│   ├── auth.js         # Routes d'authentification
│   ├── activities.js   # Routes des activités
│   └── chat.js         # Routes du chat
├── public/
│   ├── css/
│   │   └── main.css    # Styles principaux
│   ├── js/
│   │   └── app.js      # JavaScript client
│   ├── index.html      # Page principale
│   ├── login.html      # Page de connexion
│   └── register.html   # Page d'inscription
├── server.js           # Point d'entrée du serveur
├── schema.sql          # Schéma de base de données
├── package.json        # Dépendances npm
└── .env                # Variables d'environnement
```

## 🔗 API Endpoints

### Authentification
- `POST /api/auth/register` - Inscription
- `POST /api/auth/login` - Connexion
- `POST /api/auth/logout` - Déconnexion
- `GET /api/auth/me` - Profil utilisateur
- `POST /api/auth/link-partner` - Lier un partenaire

### Activités (protégées)
- `GET /api/activities` - Liste des activités
- `GET /api/activities/count` - Nombre d'activités
- `POST /api/activities` - Créer une activité
- `PUT /api/activities/:id` - Modifier une activité
- `DELETE /api/activities/:id` - Supprimer une activité

### Chat (protégées)
- `GET /api/chat/messages` - Historique des messages
- `POST /api/chat/messages` - Envoyer un message
- `GET /api/chat/unread` - Nombre de messages non lus
- `POST /api/chat/mark-read` - Marquer comme lus

### Socket.IO Events
- `authenticate` - Authentification du socket
- `send-message` - Envoyer un message
- `typing` / `stop-typing` - Indicateur de frappe
- `new-message` - Réception d'un message
- `partner-online` / `partner-offline` - Statut du partenaire

## 🛡️ Sécurité

- Mots de passe hashés avec bcrypt (12 rounds)
- Tokens JWT signés et avec expiration
- Protection Helmet pour les headers HTTP
- Validation des entrées côté serveur
- Protection contre les injections SQL (requêtes paramétrées)

## 💻 Technologies

- **Backend**: Node.js, Express.js
- **Base de données**: MariaDB/MySQL avec mysql2
- **Temps réel**: Socket.IO
- **Sécurité**: bcrypt, jsonwebtoken, helmet
- **Frontend**: HTML5, CSS3, JavaScript vanilla
- **UI**: Flatpickr (sélecteurs de date/heure)

## 📝 License

ISC

---

Fait avec 💕 pour Adrien et Justine

