<h1 align="center">Cosy Diary</h1>

<p align="center"><b>Le journal intime des couples : souvenirs, album photo, messages en temps réel, dans un espace privé à deux.</b></p>

<p align="center">
  <img src="https://img.shields.io/badge/statut-en%20production-C48A5C?style=flat-square" alt="En production"/>
  <img src="https://img.shields.io/badge/Node.js-Express-2C2D31?style=flat-square&logo=node.js" alt="Node.js"/>
  <img src="https://img.shields.io/badge/MariaDB-2C2D31?style=flat-square&logo=mariadb" alt="MariaDB"/>
  <img src="https://img.shields.io/badge/Socket.IO-2C2D31?style=flat-square&logo=socket.io" alt="Socket.IO"/>
  <img src="https://img.shields.io/badge/PWA-2C2D31?style=flat-square&logo=pwa" alt="PWA"/>
</p>

---

## Le projet

Une application web complète, conçue, développée, déployée et maintenue seul, utilisée au quotidien.
Deux personnes partagent un journal de souvenirs, un album photo chronologique, une liste d'envies et une messagerie en temps réel. Tout ce que l'un ajoute apparaît aussitôt chez l'autre.

<!-- Ajouter ici 2 ou 3 captures d'écran : docs/captures/accueil.png, album.png, messages.png -->

## Fonctionnalités principales

- **Album photo intelligent** : envoi multiple par glisser-déposer, date lue dans les EXIF, classement chronologique automatique, miniatures WebP côté serveur, visionneuse plein écran au clavier et au doigt.
- **Messagerie temps réel** (Socket.IO) : multi-appareils, indicateur de frappe, « Vu », réactions, réponses ciblées.
- **Journal et carte des souvenirs** : recherche, filtres, frise chronologique, carte des lieux.
- **Corbeille 30 jours** et bouton « Annuler » après chaque suppression.
- **Sauvegardes automatiques** chaque nuit (base et photos) et export complet des données en .zip.
- **Application installable** (PWA), thème clair, sombre ou automatique.

## Ce que le projet montre

| Domaine | Mise en œuvre |
|---|---|
| Back-end | API REST Node.js / Express, migrations de base automatiques, MariaDB |
| Temps réel | Socket.IO authentifié dès la connexion |
| Sécurité | Cookie `httpOnly` révocable, protection CSRF, CSP stricte (Helmet), bcrypt, limitation de débit, **suppression des coordonnées GPS des photos** |
| Qualité | ESLint, tests unitaires et d'API, tests de bout en bout Playwright avec contrôle d'accessibilité (axe-core), CI GitHub Actions |
| Exploitation | Auto-hébergé sur mon serveur : nginx, PM2, script de déploiement, sauvegardes et restauration testées |

## Stack

Node.js · Express · MariaDB · Socket.IO · Web Push · Leaflet · HTML / CSS / JavaScript · nginx · PM2

## Lancer le projet

```bash
git clone https://github.com/adrienelslander/cosydiary.git
cd cosydiary
cp .env.example .env   # renseigner la base MariaDB
npm install
npm start
```

La documentation complète (configuration, e-mails, sauvegardes, déploiement, API) est dans [docs/INSTALLATION.md](docs/INSTALLATION.md).

---

<p align="center">Conçu et développé par <a href="https://github.com/adrienelslander">Adrien Elslander</a></p>
