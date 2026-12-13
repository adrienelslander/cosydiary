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
- **Messages** : chat temps réel (Socket.IO) multi-appareils, indicateur de frappe, « Vu », historique paginé, séparateurs par jour, liens cliquables, suppression de ses messages ; réactions (double-tap = cœur, en combo si l'on continue), réponse à un message précis (glisser vers la droite sur téléphone), humeur du moment (8 visages, signalée dans la conversation et conservée pour de futures statistiques).
- **Réactions** sur les souvenirs et les photos (double-tap sur une photo = cœur), une par personne, sans commentaires.
- **Nous deux** : liaison des comptes sur invitation ou par code (à accepter par l'autre), durée du couple, dates importantes (anniversaires automatiques + dates personnalisées).
- **Profil** : photo de profil, informations, date de début du couple, objectif annuel, mot de passe, thème clair / sombre / auto, export complet des données (.zip), déconnexion de tous les appareils.
- **Corbeille** : tout ce qui est supprimé (photos, souvenirs, envies, dates) reste restaurable 30 jours ; bouton « Annuler » juste après une suppression.
- **Sauvegardes automatiques** chaque nuit (base + photos), visibles dans le profil.
- **Synchronisation en temps réel** : ce que l'un ajoute apparaît aussitôt chez l'autre.
- **Application installable (PWA)** : Android, iPhone (écran d'accueil) et ordinateur ; fonctionne hors ligne (dernières données et photos consultées), mises à jour en un clic, raccourcis, pastille de messages non lus.
- **Notifications push** : messages, photos, souvenirs, envies, demandes de liaison, et rappels automatiques des dates importantes (la veille et le jour J). Clés VAPID générées automatiquement. Sur iPhone, l'app doit être installée sur l'écran d'accueil (iOS 16.4+).
- **Ordinateur** : raccourcis clavier (`?` pour l'aide), glisser-déposer de photos partout.

## 🔧 Outils

- `npm run migrate` : mettre la base à jour (automatique au démarrage).
- `npm run lint` / `npm test` : vérifications et tests automatisés (unitaires + API sur une base MariaDB de test, voir `tests/api.test.js`). Lançables aussi dans GitHub Actions (onglet Actions → CI → « Run workflow »).
- `node scripts/reset-password.js email@exemple.fr` : réinitialiser un mot de passe oublié.
- `scripts/restore-backup.sh <dossier>` : restaurer une sauvegarde (automatique ou de déploiement).

La version affichée et les caches (navigateur, application installée) suivent automatiquement le champ `version` de `package.json` : pensez à l'augmenter à chaque mise en production.


### Tests

```bash
npm run lint        # ESLint + noms globaux en double
npm test            # tests unitaires et d'API (base MariaDB de test)
npm run test:e2e    # parcours complets dans un vrai navigateur, à deux personnes
```

Pour `test:e2e`, il faut une fois `npm i --no-save playwright && npx playwright install chromium`. Les tests utilisent une base de test (`TEST_DB_USER`, `TEST_DB_PASSWORD`…) qui est recréée à chaque lancement. Ils couvrent : un souvenir, les messages en direct (réponse, cœurs en combo, réactions), l'humeur du moment, la question du jour, l'écriture hors ligne, l'écran d'installation sur téléphone, l'accessibilité (axe-core) et l'absence d'erreur JavaScript.
## 🚀 Installation

Prérequis : Node.js 18+, MariaDB 10.5+ (ou MySQL 8), PM2, `mysqldump` (pour les sauvegardes).

```bash
git clone <repository> cosydiary && cd cosydiary
npm install --omit=dev
cp .env.example .env   # puis compléter
pm2 start server.js --name cosydiary && pm2 save
```

La base est créée / mise à jour **automatiquement au démarrage** (`db/migrate.js` : idempotent, uniquement des ajouts, version du schéma enregistrée). Le premier compte créé peut s'inscrire librement ; les suivants s'inscrivent grâce à un lien d'invitation.

### Configuration (`.env`)

```env
# Base de données
DB_HOST=localhost
DB_PORT=3306
DB_USER=cosyuser
DB_PASSWORD=mot_de_passe
DB_NAME=CosyDiary

# Serveur
PORT=45000
NODE_ENV=production
PUBLIC_URL=https://cosydiary.rexcorp.site      # OBLIGATOIRE en production : liens des e-mails et invitations
TZ=Europe/Paris                         # fuseau des dates, rappels et sauvegardes

# Sécurité (si JWT_SECRET est absent, un secret aléatoire est généré et gardé en base)
JWT_SECRET=une_longue_valeur_secrete
JWT_EXPIRES_IN=30d
REGISTRATION=invite                     # invite (défaut) | open | closed
# COOKIE_SECURE=false                   # seulement pour un test local en HTTP (en production : cookie HTTPS uniquement)

# Espace par couple (photos, vidéos, vocaux, corbeille comprise) : 0 = illimité
# STORAGE_QUOTA_MB=5120
# ALLOWED_ORIGINS=https://autre-domaine.fr
# ADMIN_EMAILS=vous@exemple.fr          # sinon : le tout premier compte

# Fichiers et sauvegardes
# UPLOAD_DIR=/home/vous/cosydiary-data/uploads   # défaut : public/uploads
# BACKUP_DIR=/home/vous/cosydiary-backups/auto   # défaut : ~/cosydiary-backups/auto
# BACKUP_HOUR=3
# BACKUP_KEEP_DAYS=14

# E-mails (facultatif : « mot de passe oublié » par e-mail)
# SMTP_HOST=smtp.exemple.fr
# SMTP_PORT=587
# SMTP_USER=...
# SMTP_PASS=...
# SMTP_FROM="Cosy Diary <no-reply@exemple.fr>"
```

### Envoi d'e-mails (vérification de l'adresse, double authentification, mot de passe oublié)

Dès que l'envoi d'e-mails est configuré, chaque inscription est confirmée par un code à 6 chiffres envoyé par email, et chaque connexion sur un nouvel appareil demande aussi ce code (appareil retenu 30 jours si on le souhaite). Sans configuration, ces vérifications sont en pause (message au démarrage). `TWO_FACTOR=off` les coupe volontairement.

Option simple et gratuite : **Brevo** (300 e-mails/jour). Créez un compte, ajoutez et vérifiez l'adresse d'envoi, puis dans *SMTP & API* créez une clé SMTP :

```env
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_USER=identifiant-smtp-brevo
SMTP_PASS=cle-smtp-brevo
SMTP_FROM="Cosy Diary <votre-adresse-verifiee@exemple.fr>"
```

Avec un compte **Gmail** (validation en deux étapes activée sur le compte Google, puis *Mots de passe des applications*) :

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=vous@gmail.com
SMTP_PASS=mot-de-passe-d-application-16-lettres
SMTP_FROM="Cosy Diary <vous@gmail.com>"
```

Après un redémarrage, essayez « Mot de passe oublié » avec votre adresse pour vérifier que les e-mails arrivent (et pas dans les indésirables).

### Photos et sauvegardes sur un autre disque

Pour mettre les photos, vidéos, vocaux et toutes les sauvegardes sur un disque plus grand (la base MariaDB, partagée avec d'autres applications, ne bouge pas) :

```bash
./scripts/move-data.sh                                   # état des lieux : disques, place libre, taille des données (ne modifie rien)
./scripts/move-data.sh /point-de-montage/cosydiary       # déplacement
```

Le script copie pendant que le site tourne, met en pause seulement Cosy Diary le temps de la dernière synchronisation, vérifie la copie fichier par fichier, met à jour `.env` (`UPLOAD_DIR`, `BACKUP_DIR`, `DEPLOY_BACKUP_DIR`) et revient tout seul à l'ancienne configuration si le site ne redémarre pas. Les anciens dossiers sont conservés : la commande pour les effacer est affichée à la fin.

### Vérifier qu'une sauvegarde se restaure

```bash
./scripts/test-restore.sh               # la plus récente (ou : ./scripts/test-restore.sh 2026-11-25)
```

La sauvegarde est restaurée dans une base temporaire, comparée à la base en service, chaque photo et vocal est cherché dans la sauvegarde, puis la base temporaire est supprimée. Rien d'autre n'est modifié. À faire de temps en temps (une fois par mois par exemple).

### Fonds de carte

Ils sont téléchargés par le serveur et gardés en cache 30 jours (`TILE_CACHE_DIR`, par défaut à côté du dossier des photos) : les navigateurs ne contactent jamais le fournisseur. Par défaut : OpenStreetMap, qui convient à un usage modéré. Pour un site public, prenez un fournisseur avec un quota gratuit, par exemple MapTiler (créez une clé sur maptiler.com) :

```env
MAP_TILES_URL=https://api.maptiler.com/maps/streets-v2/256/{z}/{x}/{y}.png?key=VOTRE_CLE
MAP_TILES_ATTRIBUTION=© MapTiler © les contributeurs d'OpenStreetMap
```

### Ouverture au public : à vérifier

- `REGISTRATION=open` pour que chacun puisse créer son journal (sinon : sur invitation).
- `PUBLIC_URL` défini (sinon le « mot de passe oublié » est désactivé en production).
- HTTPS obligatoire (cookies de session réservés au HTTPS en production).
- SMTP configuré : vérification de l'email, double authentification et « mot de passe oublié » en dépendent.
- `STORAGE_QUOTA_MB` adapté à la taille du disque.
- Pages légales en ligne : `/mentions-legales.html`, `/confidentialite.html`, `/conditions.html` (à relire avant l'ouverture).

## 📦 Déploiement

Sur le serveur, dans le dossier de l'application :

```bash
./deploy.sh            # ou ./deploy.sh <branche>
```

Le script : sauvegarde la base (mysqldump) et les photos dans `~/cosydiary-backups/<date>`, met à jour le code sans écraser de modification locale, installe les dépendances, migre la base, redémarre PM2 et vérifie `/api/health`. En cas d'échec, il revient automatiquement à la version précédente.

### Mise à jour automatique

```bash
scripts/auto-update.sh --install     # une seule fois
scripts/auto-update.sh --status      # état et journal
scripts/auto-update.sh --uninstall   # pour arrêter
```

Toutes les 5 minutes, le serveur regarde si `main` a reçu de nouveaux commits sur GitHub et lance alors `./deploy.sh`. Si un déploiement échoue, la version précédente est remise en place et ce commit n'est pas retenté. Le commit suivant sera essayé normalement.

Une minute après le démarrage d'une nouvelle version, chaque téléphone abonné aux notifications reçoit « Cosy Diary a été mis à jour ». À l'ouverture (ou au retour au premier plan), l'application compare sa version à celle du serveur et se recharge toute seule. Si vous êtes en train d'écrire ou d'envoyer des photos, elle propose plutôt un bouton « Mettre à jour ». Pour ne pas envoyer cette notification : `RELEASE_NOTIFY=false` dans `.env`.

En plus, le serveur fait **une sauvegarde automatique chaque nuit** dans `~/cosydiary-backups/auto/AAAA-MM-JJ` (14 jours + 1 par mois sur 12 mois). Copiez régulièrement ce dossier sur un autre disque ou un autre ordinateur : une sauvegarde sur le même disque ne protège pas d'une panne de disque.

### Copie externe des sauvegardes (recommandé)

Une sauvegarde sur le même disque que le site ne protège pas d'une panne de ce disque. Après chaque sauvegarde nocturne, le serveur peut en faire une copie ailleurs. Il copie la base du jour (les 30 dernières sont gardées) et ajoute les nouvelles photos : seules les nouveautés sont envoyées, et rien n'est jamais supprimé de la copie. Ajoutez dans `.env` l'une ou l'autre de ces lignes, ou les deux :

```bash
BACKUP_MIRROR_DIR=/mnt/disque2/cosydiary      # autre disque, clé USB, NAS monté…
BACKUP_RCLONE_REMOTE=secret:cosydiary         # stockage en ligne via rclone
```

Pour un stockage en ligne (Google Drive, Dropbox, Backblaze, OneDrive…) chiffré :

```bash
sudo apt install rclone
rclone config    # créez d'abord le remote du service (ex. « drive »), puis un remote
                 # de type « crypt » nommé « secret » qui pointe vers drive:cosydiary
```

L'état de la copie apparaît dans Profil → Nos données. En cas d'échec (disque débranché, accès expiré…), l'administrateur est alerté.

### Vidéos de l'album

L'album accepte aussi les vidéos MP4, MOV (iPhone) et WebM, jusqu'à 300 Mo chacune. On peut changer cette limite avec `MAX_VIDEO_MB` dans `.env`. Comme pour les photos, la position GPS est retirée du fichier, sans le réencoder. L'image d'aperçu et la date de tournage sont lues par le téléphone au moment de l'envoi.

Si un serveur web (nginx…) est placé devant l'application, il doit accepter des envois de cette taille, sinon les vidéos sont refusées (« Fichier trop lourd pour le serveur ») :

```nginx
client_max_body_size 300M;
```

### Films (affiches automatiques)

Dans Envies → Films, la recherche propose les films avec leur affiche, leur année et leur genre, grâce à la base gratuite TMDB. Pour l'activer :

1. Créez un compte sur [themoviedb.org](https://www.themoviedb.org/signup), puis allez dans Paramètres → API et demandez une clé (usage personnel).
2. Ajoutez-la dans `.env` : `TMDB_API_KEY=votre_clé` (ou `TMDB_TOKEN=` avec le « jeton d'accès en lecture »).
3. Redémarrez l'application.

Seul le titre tapé est envoyé à TMDB. Les affiches sont téléchargées une fois par votre serveur et servies par lui : les téléphones ne contactent jamais TMDB. Sans clé, tout fonctionne quand même, on ajoute alors les films par leur titre.

### Carte des souvenirs

La vue « Carte » du journal place vos souvenirs selon leur lieu. Pour trouver les coordonnées, le serveur envoie **seulement le nom du lieu** (par exemple « Annecy ») au service gratuit OpenStreetMap Nominatim. Chaque lieu n'est cherché qu'une fois et gardé en base. Le fond de carte vient d'OpenStreetMap. Pour désactiver la carte : `GEOCODING=false` dans `.env`.

### Surveillance du site

```bash
scripts/watchdog.sh --install     # une seule fois
scripts/watchdog.sh --status
```

Toutes les 5 minutes, le serveur vérifie que le site répond. Sinon, il le redémarre. S'il reste arrêté, l'administrateur est alerté, puis prévenu quand le site est rétabli. L'espace disque est aussi surveillé : alerte sous 2 Go libres.

Les alertes arrivent en notification sur les appareils de l'administrateur, et par e-mail si l'envoi d'e-mails est configuré (`SMTP_HOST`…), à l'adresse `ALERT_EMAIL` ou à défaut à celle de l'administrateur. L'administrateur est le premier compte créé, ou ceux listés dans `ADMIN_EMAILS`.

## 🔌 API

| Domaine | Routes |
|---|---|
| Auth | `GET /api/auth/config`, `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/logout-all`, `GET /api/auth/me`, `PUT /api/auth/profile`, `POST/DELETE /api/auth/avatar`, `POST /api/auth/change-password`, `POST /api/auth/forgot`, `POST /api/auth/reset` |
| Couple | `POST /api/auth/invitations`, `GET /api/auth/invitations/:token`, `GET/POST /api/auth/link-requests`, `POST /api/auth/link-requests/:id/accept`, `DELETE /api/auth/link-requests/:id`, `POST /api/auth/unlink-partner` |
| Souvenirs | `GET/POST /api/activities`, `PUT/DELETE /api/activities/:id` |
| Photos | `GET /api/photos`, `POST /api/photos` (`photos` multiple + `meta` JSON `[{caption, takenAt, activityId}]`), `PUT/DELETE /api/photos/:id` |
| Dates, envies | `GET/POST /api/dates`, `PUT/DELETE /api/dates/:id`, `GET/POST /api/wishes`, `PUT/DELETE /api/wishes/:id`, `POST /api/wishes/:id/complete` |
| Corbeille | `GET /api/trash`, `POST /api/trash/:type/:id/restore`, `DELETE /api/trash/:type/:id`, `DELETE /api/trash` |
| Chat | `GET /api/chat/messages?before=<id>`, `POST /api/chat/messages` (`replyTo` facultatif), `DELETE /api/chat/messages/:id`, `GET /api/chat/unread`, `POST /api/chat/mark-read`, `POST /api/chat/mood`, `GET /api/chat/moods` |
| Réactions | `PUT /api/reactions/:type/:id` (`message`, `activity`, `photo` ; `{ reaction }` ou `null`), `POST /api/reactions/:type/:id/hearts` |
| Divers | `GET /api/stats`, `GET /api/export`, `GET /api/push/key`, `POST /api/push/subscribe|unsubscribe|test`, `GET /api/system/status`, `POST /api/system/backup`, `GET /api/health` |

Les fichiers `/uploads/*` ne sont servis qu'aux membres du couple concerné.

## 🛡️ Sécurité et vie privée

- Session dans un cookie `httpOnly` (jamais lisible par le JavaScript), révocable (changement de mot de passe, « déconnecter tous les appareils »).
- Protection CSRF (vérification de l'origine + cookies SameSite), pas de CORS ouvert, Socket.IO authentifié dès la connexion.
- Limitation de débit : connexion, inscription, demandes de liaison, messages, envois de photos.
- Inscription sur invitation ; une liaison par code doit être acceptée par l'autre.
- Photos privées, noms de fichiers imprévisibles, **position GPS retirée** à l'envoi (sans perte de qualité), y compris des photos déjà présentes.
- Couple : une seule source de vérité (`users.couple_id`), le partenaire est l'autre membre du couple.
- Mots de passe bcrypt, Helmet (CSP stricte en production), validation des entrées.

## 📝 Licence

ISC © Adrien et Hannah
