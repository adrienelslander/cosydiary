# Cosy Diary 💛

Le journal intime des couples : souvenirs, album photo chronologique, messages en temps réel et dates importantes, dans un espace privé à deux.

## ✨ Fonctionnalités

- **Accueil** : jours ensemble, statistiques, objectif annuel, prochaines dates, souvenirs « ce jour-là », dernières photos.
- **Journal** : souvenirs avec date, heure, lieu, catégorie, coup de cœur (1 à 5 ❤️) et ressenti ; recherche, filtres par année et catégorie, frise par mois.
- **Album photo** :
  - envoi de plusieurs photos à la fois (30 max), glisser-déposer ;
  - **date facultative** par photo : les photos se classent toutes seules dans l'ordre chronologique (sans date, elles sont classées à leur date d'ajout) ;
  - date de prise de vue lue automatiquement dans la photo (EXIF) quand elle existe ;
  - regroupement par année et par mois, tri plus récentes / plus anciennes, filtre par année ;
  - visionneuse plein écran (flèches, clavier, glisser au doigt), modification de la légende et de la date, téléchargement, suppression ;
  - réduction automatique des très grosses photos avant l'envoi (2560 px) ;
  - miniatures WebP générées par le serveur (si `sharp` est disponible), favorites, recherche par légende, partage vers les applis du téléphone ;
  - photos rattachées à un souvenir du journal.
- **Nos envies** : la liste des choses à vivre à deux ; une envie réalisée devient un souvenir en un clic.
- **Messages** : chat temps réel (Socket.IO) multi-appareils, indicateur de frappe, « Vu », historique paginé, séparateurs par jour, liens cliquables, suppression de ses messages.
- **Nous deux** : liaison des comptes par code, durée du couple, dates importantes (anniversaires automatiques + dates personnalisées).
- **Profil** : photo de profil, informations, date de début du couple, objectif annuel, mot de passe, thème clair / sombre / auto, export complet des données (.zip).
- **Synchronisation en temps réel** : ce que l'un ajoute apparaît aussitôt chez l'autre.
- **Application installable (PWA)** : Android, iPhone (écran d'accueil) et ordinateur ; fonctionne hors ligne (dernières données et photos consultées), mises à jour en un clic, raccourcis, pastille de messages non lus.
- **Notifications push** : messages, photos, souvenirs, envies, et rappels automatiques des dates importantes (la veille et le jour J). Clés VAPID générées automatiquement. Sur iPhone, l'app doit être installée sur l'écran d'accueil (iOS 16.4+).
- **Ordinateur** : raccourcis clavier (`?` pour l'aide), glisser-déposer de photos partout.

## 🔧 Outils

- `npm run migrate` : mettre la base à jour (automatique au démarrage).
- `node scripts/reset-password.js email@exemple.fr` : réinitialiser un mot de passe oublié.
- `scripts/restore-backup.sh <dossier>` : restaurer une sauvegarde faite par `deploy.sh`.

La version affichée et les caches (navigateur, application installée) suivent automatiquement le champ `version` de `package.json` : pensez à l'augmenter à chaque mise en production.

## 🚀 Installation

Prérequis : Node.js 18+, MariaDB 10.5+ (ou MySQL 8), PM2.

```bash
git clone <repository> cosydiary && cd cosydiary
npm install --omit=dev
cp .env.example .env   # puis compléter
pm2 start server.js --name cosydiary && pm2 save
```

La base est créée / mise à jour **automatiquement au démarrage** (`db/migrate.js`, idempotent, uniquement des ajouts). Pour la lancer à la main : `npm run migrate`.

### Configuration (`.env`)

```env
DB_HOST=localhost
DB_PORT=3306
DB_USER=cosyuser
DB_PASSWORD=mot_de_passe
DB_NAME=CosyDiary
JWT_SECRET=une_longue_valeur_secrete
JWT_EXPIRES_IN=30d
PORT=45000
NODE_ENV=production
# COOKIE_SECURE=true   # si le site est servi uniquement en HTTPS
```

## 📦 Déploiement

Sur le serveur, dans le dossier de l'application :

```bash
./deploy.sh            # ou ./deploy.sh <branche>
```

Le script : sauvegarde la base (mysqldump) et les photos dans `~/cosydiary-backups/<date>`, met à jour le code sans écraser de modification locale, installe les dépendances, migre la base, redémarre PM2 et vérifie `/api/health`. En cas d'échec, il revient automatiquement à la version précédente.

Restaurer une sauvegarde : `scripts/restore-backup.sh ~/cosydiary-backups/<date>`.

## 🔌 API

| Domaine | Routes |
|---|---|
| Auth | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `PUT /api/auth/profile`, `POST /api/auth/change-password`, `POST /api/auth/link-partner`, `POST /api/auth/unlink-partner` |
| Souvenirs | `GET/POST /api/activities`, `PUT/DELETE /api/activities/:id`, `GET /api/activities/count` |
| Photos | `GET /api/photos?order=asc\|desc`, `POST /api/photos` (champ `photos` multiple + `meta` JSON `[{caption, takenAt}]`, ou `photo` + `caption` + `takenAt`), `PUT/DELETE /api/photos/:id` |
| Dates | `GET/POST /api/dates`, `PUT/DELETE /api/dates/:id` |
| Chat | `GET /api/chat/messages?before=<id>`, `POST /api/chat/messages`, `GET /api/chat/unread`, `POST /api/chat/mark-read` |
| Divers | `GET /api/stats`, `GET /api/health` |

Socket.IO : `authenticate`, `send-message`, `typing` / `stop-typing` → `new-message`, `message-sent`, `messages-read`, `partner-online` / `partner-offline`, `partner-linked`, `photos-added`.

## 🛡️ Sécurité

- Mots de passe bcrypt, JWT, limitation des tentatives de connexion.
- Le couple et le partenaire sont toujours relus en base (jamais pris d'un token potentiellement périmé).
- Photos : type vérifié par signature binaire, extension imposée côté serveur.
- Helmet (CSP en production), validation des entrées.

## 📝 Licence

ISC © Adrien et Hannah
